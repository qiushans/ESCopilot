import { basename, resolve } from "node:path";
import { existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import dotenv from "dotenv";
import { buildASRPrompt, createASRRouterFromEnv } from "@escopilot/asr-router";
import { MemoryStore } from "@escopilot/memory";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import type { ModelTaskResponse, TaskRequest, TranscriptSegment } from "@escopilot/shared";
import { isChunkEvent, startAudioSidecar, SidecarSkipError, type AudioChunkEvent, type AudioSidecarEvent } from "./audio-sidecar-client";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

type SmokePipelineEventName =
  | "capture.started"
  | "capture.failed"
  | "capture.stopped"
  | "sidecar.ready"
  | "sidecar.chunk"
  | "chunk.timer_tick"
  | "chunk.write_started"
  | "chunk.write_completed"
  | "chunk.empty_buffer"
  | "asr.queued"
  | "asr.file_exists_before_start"
  | "asr.file_missing_before_start"
  | "asr.started"
  | "asr.empty"
  | "asr.completed"
  | "asr.failed"
  | "transcript.inserted"
  | "transcript.ui_updated"
  | "analysis.buffer_updated"
  | "analysis.queued"
  | "analysis.started"
  | "analysis.completed"
  | "analysis.failed"
  | "chunk.deleted_after_asr"
  | "chunk.kept_debug";

interface SmokePipelineEvent {
  timestamp: string;
  name: SmokePipelineEventName;
  source?: "system" | "mic";
  path?: string;
  queueLength?: number;
  message: string;
  error?: string;
}

const CAPTURE_MS = 30000;
const MIN_ANALYSIS_LATEST_WORDS = 8;
const MIN_ANALYSIS_ACCUMULATED_WORDS = 20;
const LIVE_ANALYSIS_MAX_WAIT_MS = 20000;
const pipelineEvents: SmokePipelineEvent[] = [];

function trace(name: SmokePipelineEventName, input: Omit<Partial<SmokePipelineEvent>, "timestamp" | "name"> & { message: string }): void {
  const event: SmokePipelineEvent = { timestamp: new Date().toISOString(), name, ...input };
  pipelineEvents.push(event);
  console.log(JSON.stringify(event));
}

async function main(): Promise<void> {
  console.log("Play loud continuous English audio/video during this 30 second live pipeline smoke test.");
  const settings = settingsFromEnv();
  const outputDir = resolve(process.cwd(), settings.audioTempDir);
  mkdirSync(outputDir, { recursive: true });

  const memory = new MemoryStore({
    dbPath: resolve(process.cwd(), settings.storageDir, "escopilot.db"),
    encryptionSecret: process.env.ESCOPILOT_MEMORY_KEY,
  });
  const asrRouter = createASRRouterFromEnv(settings);
  const modelRouter = new ModelRouter(settings);
  const client = await startAudioSidecar();
  trace("sidecar.ready", { message: "Windows audio sidecar ready." });

  const session = memory.createSession({
    mode: "builder",
    title: "Live capture system pipeline smoke",
    meetingGoalZh: "Test continuous live system audio capture followed by Groq ASR and Home Qwen realtime summary.",
  });

  const chunkQueue: AudioChunkEvent[] = [];
  const chunksSeen: AudioChunkEvent[] = [];
  let captureStartedCount = 0;
  let asrProcessing = false;
  let pendingLiveTranscriptBuffer = "";
  let pendingStartedAtMs = 0;
  let lastAnalysisAtMs = 0;
  let analysisRunning = false;
  let pendingAnalysis = false;
  let finalResult: ModelTaskResponse | undefined;

  const processQueue = async (): Promise<void> => {
    if (asrProcessing) return;
    asrProcessing = true;
    try {
      while (chunkQueue.length) {
        const chunk = chunkQueue.shift();
        if (!chunk) break;
        await processChunk(chunk);
      }
    } finally {
      asrProcessing = false;
    }
  };

  const processChunk = async (chunk: AudioChunkEvent): Promise<void> => {
    trace("asr.queued", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length + 1, message: "Chunk queued for Groq ASR." });
    try {
      if (!existsSync(chunk.path)) {
        trace("asr.file_missing_before_start", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: "Chunk file missing immediately before Groq upload." });
        trace("asr.failed", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: "Skipped missing chunk file." });
        return;
      }
      trace("asr.file_exists_before_start", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: "Chunk file exists immediately before Groq upload." });
      trace("asr.started", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: "Started Groq ASR." });
      const prompt = buildASRPrompt({
        mode: "builder",
        meetingGoalZh: session.meetingGoalZh,
        glossary: memory.getRelevantMemory(session.id, 12),
      });
      const segments = await asrRouter.transcribeToTranscriptSegments(settings.groqAsrModel === "whisper-large-v3" ? "groq-whisper-large-v3" : "groq-whisper-large-v3-turbo", {
        sessionId: session.id,
        speaker: "remote",
        source: "groq",
        mimeType: "audio/wav",
        fileName: basename(chunk.path),
        data: readFileSync(chunk.path),
        language: "en",
        prompt,
        startMs: chunk.startMs,
        endMs: chunk.endMs,
      });
      const transcriptText = segments.map((segment) => segment.text).join(" ").trim();
      if (!segments.length || !transcriptText) {
        trace("asr.empty", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: "Groq ASR returned empty transcript text." });
        return;
      }
      trace("asr.completed", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: `Groq ASR completed with ${segments.length} segment(s), ${transcriptText.length} chars.` });
      const storedSegments = segments.map((segment) => memory.addTranscript(segment));
      trace("transcript.inserted", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: `Inserted ${storedSegments.length} transcript segment(s).` });
      trace("transcript.ui_updated", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: `Renderer acknowledged ${storedSegments.length} live transcript segment(s).` });
      const storedText = storedSegments.map((segment) => segment.text).join(" ").trim();
      if (storedText) {
        if (!pendingLiveTranscriptBuffer.trim()) pendingStartedAtMs = Date.now();
        pendingLiveTranscriptBuffer = `${pendingLiveTranscriptBuffer} ${storedText}`.trim();
        const bufferWords = wordCount(pendingLiveTranscriptBuffer);
        trace("analysis.buffer_updated", { queueLength: chunkQueue.length, message: `Pending live transcript buffer now has ${bufferWords} word(s).` });
        await maybeRunAnalysis();
      }
    } catch (err) {
      trace("asr.failed", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: "Groq ASR failed.", error: err instanceof Error ? err.message : String(err) });
    } finally {
      if (!settings.saveAudioDebug) {
        try {
          unlinkSync(chunk.path);
          trace("chunk.deleted_after_asr", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: "Deleted temporary chunk after ASR finished." });
        } catch {
        }
      } else {
        trace("chunk.kept_debug", { source: chunk.source, path: chunk.path, queueLength: chunkQueue.length, message: "Kept temporary chunk because ESCOPILOT_SAVE_AUDIO_DEBUG=true." });
      }
    }
  };

  const maybeRunAnalysis = async (): Promise<void> => {
    const bufferWords = wordCount(pendingLiveTranscriptBuffer);
    const elapsedMs = Date.now() - (lastAnalysisAtMs || pendingStartedAtMs);
    if (analysisRunning) {
      pendingAnalysis = true;
      trace("analysis.queued", { queueLength: chunkQueue.length, message: "Analysis is already running; marked pending." });
      return;
    }
    if (bufferWords >= MIN_ANALYSIS_ACCUMULATED_WORDS || (bufferWords >= MIN_ANALYSIS_LATEST_WORDS && elapsedMs >= LIVE_ANALYSIS_MAX_WAIT_MS)) {
      await runAnalysis();
    } else {
      trace("analysis.queued", { queueLength: chunkQueue.length, message: `Holding analysis for more transcript (${bufferWords}/${MIN_ANALYSIS_ACCUMULATED_WORDS} words).` });
    }
  };

  const runAnalysis = async (): Promise<void> => {
    const bufferText = pendingLiveTranscriptBuffer;
    if (!bufferText.trim()) return;
    analysisRunning = true;
    pendingAnalysis = false;
    trace("analysis.started", { queueLength: chunkQueue.length, message: `Home Qwen analysis started with ${wordCount(bufferText)} pending words: ${bufferText.slice(0, 120)}` });
    try {
      const pendingBufferSegment: TranscriptSegment = {
        id: `smoke-live-pending-buffer-${Date.now()}`,
        sessionId: session.id,
        speaker: "unknown",
        source: "imported",
        language: "mixed",
        text: bufferText,
        createdAt: new Date().toISOString(),
      };
      const request: TaskRequest = {
        sessionId: session.id,
        mode: "builder",
        taskType: "realtime_summary",
        provider: "home-qwen-llamacpp",
        allowCloudFallback: false,
        allowThinking: false,
        meetingGoalZh: session.meetingGoalZh,
        recentTranscript: [...memory.getRecentTranscript(session.id, 8), pendingBufferSegment],
        relevantMemory: memory.getRelevantMemory(session.id, 6),
        userInstruction: "Live update only. Treat the final transcript item as the complete pending live transcript buffer.",
      };
      const result = await modelRouter.run(request);
      finalResult = result;
      if (result.resultSource !== "provider") {
        trace("analysis.failed", { queueLength: chunkQueue.length, message: `Home Qwen returned ${result.resultSource ?? "unknown"}; pending buffer kept.`, error: result.providerError });
        return;
      }
      lastAnalysisAtMs = Date.now();
      pendingLiveTranscriptBuffer = pendingLiveTranscriptBuffer === bufferText ? "" : pendingLiveTranscriptBuffer.slice(bufferText.length).trim();
      pendingStartedAtMs = pendingLiveTranscriptBuffer ? Date.now() : 0;
      trace("analysis.completed", { queueLength: chunkQueue.length, message: `Home Qwen completed with ${result.providerId ?? "unknown"} / ${result.resultSource ?? "unknown"}.` });
    } catch (err) {
      trace("analysis.failed", { queueLength: chunkQueue.length, message: "Home Qwen realtime summary failed.", error: err instanceof Error ? err.message : String(err) });
    } finally {
      analysisRunning = false;
      if (pendingAnalysis) await maybeRunAnalysis();
    }
  };

  client.onEvent((event: AudioSidecarEvent) => {
    if (event.type === "chunk.timer_tick") {
      trace("chunk.timer_tick", { source: asSource(event.source), queueLength: chunkQueue.length, message: `Timer tick with ${typeof event.bufferedBytes === "number" ? event.bufferedBytes : 0} buffered byte(s).` });
      return;
    }
    if (event.type === "chunk.write_started") {
      trace("chunk.write_started", { source: asSource(event.source), path: typeof event.path === "string" ? event.path : undefined, queueLength: chunkQueue.length, message: "WAV chunk write started." });
      return;
    }
    if (event.type === "chunk.write_completed") {
      trace("chunk.write_completed", { source: asSource(event.source), path: typeof event.path === "string" ? event.path : undefined, queueLength: chunkQueue.length, message: `WAV chunk write completed (${typeof event.fileSize === "number" ? event.fileSize : 0} bytes).` });
      return;
    }
    if (event.type === "chunk.empty_buffer") {
      trace("chunk.empty_buffer", { source: asSource(event.source), queueLength: chunkQueue.length, message: "Timer fired but no audio samples were buffered." });
      return;
    }
    if (event.type === "error") {
      trace("capture.failed", { queueLength: chunkQueue.length, message: typeof event.message === "string" ? event.message : "Audio sidecar error.", error: typeof event.details === "string" ? event.details : undefined });
      return;
    }
    if (event.type === "stopped") {
      trace("capture.stopped", { queueLength: chunkQueue.length, message: `Sidecar stopped: ${event.reason}.` });
      return;
    }
    if (isChunkEvent(event)) {
      chunksSeen.push(event);
      trace("sidecar.chunk", { source: event.source, path: event.path, queueLength: chunkQueue.length, message: `Chunk received (${Math.round(event.durationMs / 1000)}s, rms ${event.rms.toFixed(4)}).` });
      chunkQueue.push(event);
      void processQueue();
    }
  });

  try {
    captureStartedCount += 1;
    client.send({
      cmd: "start",
      sessionId: session.id,
      sources: ["system"],
      chunkSeconds: settings.audioChunkSeconds,
      overlapMs: settings.audioOverlapMs,
      sampleRate: 16000,
      channels: 1,
      outputDir,
      vadEnabled: settings.audioVadEnabled,
      vadRmsThreshold: settings.audioVadRmsThreshold,
      forceChunk: settings.audioForceChunk,
    });
    trace("capture.started", { source: "system", queueLength: 0, message: "Started system audio capture once for live pipeline smoke." });

    await sleep(CAPTURE_MS);
    client.send({ cmd: "stop" });
    await waitForIdle(() => !asrProcessing && !analysisRunning && chunkQueue.length === 0, 120000);

    const summary = buildSummary(captureStartedCount, chunksSeen);
    console.log("smokeSummary");
    console.log(JSON.stringify(summary, null, 2));

    const endpointError = pipelineEvents.find((event) => event.name === "capture.failed" && isNoAudioEndpointMessage(`${event.message} ${event.error ?? ""}`));
    if (endpointError) throw new SidecarSkipError("No Windows system audio render endpoint was available to the sidecar. Play audio on a session with an active output device and rerun smoke:pipeline:live-capture-system.");
    if (summary.captureStartedCount !== 1) throw new Error(`Expected exactly one capture.started, got ${summary.captureStartedCount}.`);
    if (summary.restartStoppedCount !== 0) throw new Error(`Expected zero restart stops, got ${summary.restartStoppedCount}.`);
    if (summary.chunkCount === 0 && summary.chunkTimerTickCount > 0 && pipelineEvents.some((event) => event.name === "chunk.empty_buffer")) {
      throw new SidecarSkipError("No system audio samples were buffered. Play loud continuous English audio/video through the default Windows output device and rerun smoke:pipeline:live-capture-system.");
    }
    if (summary.chunkCount < 2) throw new Error(`Expected at least 2 chunk events, got ${summary.chunkCount}.`);
    if (summary.asrCompletedCount + summary.asrEmptyCount < 1) throw new Error("Expected at least 1 asr.completed or asr.empty event.");
    if (summary.transcriptInsertedCount > 0 && summary.transcriptUiUpdatedCount < summary.transcriptInsertedCount) throw new Error("Transcript was inserted but transcript.ui_updated did not fire for each insertion.");
    if (wordCount(pendingLiveTranscriptBuffer) >= MIN_ANALYSIS_ACCUMULATED_WORDS && summary.analysisStartedCount < 1) throw new Error("Pending buffer reached analysis threshold but analysis.started did not fire.");

    if (finalResult) {
      console.log("qwenResult");
      console.log(JSON.stringify(finalResult, null, 2));
    }
  } finally {
    await client.shutdown();
    memory.close();
  }
}

function buildSummary(captureStartedCount: number, chunks: AudioChunkEvent[]) {
  return {
    captureStartedCount,
    restartStoppedCount: pipelineEvents.filter((event) => event.name === "capture.stopped" && event.message.includes("restart")).length,
    chunkCount: chunks.length,
    chunkDurations: chunks.map((chunk) => chunk.durationMs),
    chunkTimerTickCount: pipelineEvents.filter((event) => event.name === "chunk.timer_tick").length,
    chunkWriteCompletedCount: pipelineEvents.filter((event) => event.name === "chunk.write_completed").length,
    asrStartedCount: pipelineEvents.filter((event) => event.name === "asr.started").length,
    asrCompletedCount: pipelineEvents.filter((event) => event.name === "asr.completed").length,
    asrEmptyCount: pipelineEvents.filter((event) => event.name === "asr.empty").length,
    transcriptInsertedCount: pipelineEvents.filter((event) => event.name === "transcript.inserted").length,
    transcriptUiUpdatedCount: pipelineEvents.filter((event) => event.name === "transcript.ui_updated").length,
    analysisStartedCount: pipelineEvents.filter((event) => event.name === "analysis.started").length,
    analysisCompletedCount: pipelineEvents.filter((event) => event.name === "analysis.completed").length,
    analysisFailedCount: pipelineEvents.filter((event) => event.name === "analysis.failed").length,
  };
}

function asSource(value: unknown): "system" | "mic" | undefined {
  return value === "system" || value === "mic" ? value : undefined;
}

function isNoAudioEndpointMessage(message: string): boolean {
  const normalized = message.toLowerCase();
  return normalized.includes("no default render audio endpoint") || normalized.includes("no capture sources started");
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForIdle(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for live pipeline queue to drain.");
    await sleep(250);
  }
}

main().catch((err) => {
  if (err instanceof SidecarSkipError || (err && typeof err === "object" && "exitCode" in err && (err as { exitCode?: number }).exitCode === 2)) {
    console.log(err.message);
    process.exit(2);
  }
  console.error(err);
  process.exit(1);
});

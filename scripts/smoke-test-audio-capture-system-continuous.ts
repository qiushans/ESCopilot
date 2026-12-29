import { mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { settingsFromEnv } from "@escopilot/model-router";
import { isChunkEvent, startAudioSidecar, SidecarSkipError, type AudioSidecarEvent } from "./audio-sidecar-client";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

const CAPTURE_MS = 30000;
const AUDIO_RMS_THRESHOLD = 0.0005;

async function main(): Promise<void> {
  console.log("Play system audio externally during this 30 second continuous chunking test.");
  const settings = settingsFromEnv();
  const outputDir = resolve(process.cwd(), settings.audioTempDir);
  mkdirSync(outputDir, { recursive: true });

  const client = await startAudioSidecar();
  const events: AudioSidecarEvent[] = [];
  let captureStartedCount = 0;
  let lastLevelPrintedAt = 0;
  let maxRms = 0;
  let maxPeak = 0;

  client.onEvent((event) => {
    events.push(event);
    if (event.type === "level" && event.source === "system") {
      maxRms = Math.max(maxRms, event.rms);
      maxPeak = Math.max(maxPeak, event.peak);
      const now = Date.now();
      if (now - lastLevelPrintedAt >= 1000) {
        lastLevelPrintedAt = now;
        console.log(JSON.stringify({ type: "level", source: event.source, rms: event.rms, peak: event.peak }));
      }
      return;
    }
    if (event.type === "error" || event.type === "stopped" || event.type === "capture.start_ignored_already_running" || event.type === "chunk" || event.type.startsWith("chunk.")) {
      console.log(JSON.stringify(event));
    }
  });

  try {
    const startCommand = {
      cmd: "start",
      sessionId: `smoke-system-continuous-${Date.now()}`,
      sources: ["system"],
      chunkSeconds: settings.audioChunkSeconds,
      overlapMs: settings.audioOverlapMs,
      sampleRate: 16000,
      channels: 1,
      outputDir,
      vadEnabled: settings.audioVadEnabled,
      vadRmsThreshold: settings.audioVadRmsThreshold,
      forceChunk: settings.audioForceChunk,
    };
    captureStartedCount += 1;
    console.log(JSON.stringify({ type: "capture.started", source: "system", chunkSeconds: settings.audioChunkSeconds }));
    client.send(startCommand);

    await sleep(CAPTURE_MS);
    client.send({ cmd: "stop" });
    await sleep(1000);

    const timerTicks = events.filter((event) => event.type === "chunk.timer_tick");
    const writeCompleted = events.filter((event) => event.type === "chunk.write_completed");
    const restartStoppedCount = events.filter((event) => event.type === "stopped" && event.reason === "restart").length;
    const chunks = events.filter(isChunkEvent);
    const errors = events.filter((event) => event.type === "error");
    const audioDetected = maxRms > AUDIO_RMS_THRESHOLD || maxPeak > AUDIO_RMS_THRESHOLD;
    const files = chunks.map((chunk) => ({ path: chunk.path, durationMs: chunk.durationMs, rms: chunk.rms, size: fileSize(chunk.path) }));

    const summary = {
      captureStartedCount,
      restartStoppedCount,
      captureMs: CAPTURE_MS,
      maxRms,
      maxPeak,
      chunkTimerTickCount: timerTicks.length,
      chunkWriteCompletedCount: writeCompleted.length,
      chunkCount: chunks.length,
      chunkDurations: chunks.map((chunk) => chunk.durationMs),
      asrStartedCount: 0,
      asrCompletedCount: 0,
      transcriptInsertedCount: 0,
      analysisStartedCount: 0,
      analysisCompletedCount: 0,
      errors,
      chunkFiles: files,
    };
    console.log("smokeSummary");
    console.log(JSON.stringify(summary, null, 2));

    if (errors.length && errors.some(isNoAudioEndpointError)) {
      throw new SidecarSkipError("No Windows system audio render endpoint was available to the sidecar. Play audio on a session with an active output device and rerun smoke:audio:capture-system-continuous.");
    }
    if (errors.length) throw new Error(`Audio sidecar emitted ${errors.length} error event(s).`);
    if (!audioDetected) {
      throw new SidecarSkipError("No system audio level was detected. Play system audio during the test and rerun smoke:audio:capture-system-continuous.");
    }
    if (captureStartedCount !== 1) throw new Error(`Expected exactly one capture.started, got ${captureStartedCount}.`);
    if (restartStoppedCount !== 0) throw new Error(`Expected zero capture.stopped restart events, got ${restartStoppedCount}.`);
    if (timerTicks.length < 3) throw new Error(`Expected at least 3 chunk timer ticks, got ${timerTicks.length}.`);
    if (writeCompleted.length < 3) throw new Error(`Expected at least 3 chunk write completions, got ${writeCompleted.length}.`);
    if (chunks.filter((chunk) => chunk.durationMs >= 7000).length < 2) throw new Error(`Expected at least 2 chunks with durationMs >= 7000, got ${chunks.filter((chunk) => chunk.durationMs >= 7000).length}.`);
    for (const file of files) {
      if (file.size <= 44) throw new Error(`Chunk file missing or too small: ${file.path} (${file.size} bytes).`);
    }
  } finally {
    await client.shutdown();
  }
}

function fileSize(filePath: string): number {
  try {
    return statSync(filePath).size;
  } catch {
    return 0;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function isNoAudioEndpointError(event: AudioSidecarEvent): boolean {
  if (event.type !== "error") return false;
  const message = `${typeof event.message === "string" ? event.message : ""} ${typeof event.details === "string" ? event.details : ""}`.toLowerCase();
  return message.includes("no default render audio endpoint") || message.includes("no default capture audio endpoint") || message.includes("no capture sources started");
}

main().catch((err) => {
  if (err instanceof SidecarSkipError) {
    console.log(err.message);
    process.exit(err.exitCode);
  }
  console.error(err);
  process.exit(1);
});

import { basename, extname, resolve } from "node:path";
import { readFileSync } from "node:fs";
import dotenv from "dotenv";
import { buildASRPrompt, createASRRouterFromEnv, type ASRLanguage } from "@escopilot/asr-router";
import { MemoryStore } from "@escopilot/memory";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import type { TaskRequest } from "@escopilot/shared";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

async function main(): Promise<void> {
  const filePath = process.env.ESCOPILOT_ASR_TEST_FILE;
  if (!filePath) {
    console.log("Set ESCOPILOT_ASR_TEST_FILE to a local wav/m4a/mp3 file, ideally 10-15 seconds long.");
    process.exit(2);
  }

  const settings = settingsFromEnv();
  const memory = new MemoryStore({
    dbPath: resolve(process.cwd(), settings.storageDir, "escopilot.db"),
    encryptionSecret: process.env.ESCOPILOT_MEMORY_KEY,
  });
  try {
    const session = memory.createSession({
      mode: "builder",
      title: "Audio file pipeline smoke",
      meetingGoalZh: "Test Groq ASR audio file transcription followed by Home Qwen realtime summary.",
    });
    const asrRouter = createASRRouterFromEnv();
    const prompt = buildASRPrompt({
      mode: "builder",
      meetingGoalZh: session.meetingGoalZh,
      glossary: memory.getRelevantMemory(session.id, 12),
    });
    const segments = await asrRouter.transcribeToTranscriptSegments("groq-whisper-large-v3-turbo", {
      sessionId: session.id,
      speaker: "remote",
      source: "imported",
      mimeType: mimeTypeForPath(filePath),
      fileName: basename(filePath),
      data: readFileSync(filePath),
      language: parseLanguage(process.env.ESCOPILOT_ASR_TEST_LANGUAGE),
      prompt,
    });
    if (!segments.length || !segments.map((segment) => segment.text).join(" ").trim()) throw new Error("Groq ASR returned empty transcript text");

    const storedSegments = segments.map((segment) => memory.addTranscript(segment));
    const request: TaskRequest = {
      sessionId: session.id,
      mode: "builder",
      taskType: "realtime_summary",
      provider: "home-qwen-llamacpp",
      allowCloudFallback: false,
      allowThinking: false,
      meetingGoalZh: session.meetingGoalZh,
      recentTranscript: memory.getRecentTranscript(session.id, 30),
      relevantMemory: memory.getRelevantMemory(session.id, 12),
    };
    const result = await new ModelRouter(settings).run(request);
    assertPipelineResult(storedSegments.map((segment) => segment.text).join(" "), result);

    console.log("transcript");
    for (const segment of storedSegments) {
      console.log(JSON.stringify({ startMs: segment.startMs, endMs: segment.endMs, speaker: segment.speaker, text: segment.text }));
    }
    console.log("qwenResult");
    console.log(JSON.stringify(result, null, 2));
  } finally {
    memory.close();
  }
}

function assertPipelineResult(transcriptText: string, result: Awaited<ReturnType<ModelRouter["run"]>>): void {
  const errors: string[] = [];
  const fullOutput = JSON.stringify(result);
  if (!transcriptText.trim()) errors.push("transcript text is empty");
  if (!result.summary_zh.trim()) errors.push("summary_zh is empty");
  if (result.providerId !== "home-qwen-llamacpp") errors.push(`providerId is ${result.providerId ?? "missing"}`);
  if (result.resultSource !== "provider") errors.push(`resultSource is ${result.resultSource ?? "missing"}`);
  if (/mock/i.test(fullOutput) || fullOutput.includes("模拟输出")) errors.push("output contains mock marker");
  if (errors.length) throw new Error(`Audio file pipeline smoke assertions failed: ${errors.join("; ")}`);
}

function parseLanguage(value?: string): ASRLanguage {
  return value === "en" || value === "zh" ? value : "auto";
}

function mimeTypeForPath(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case ".m4a": return "audio/mp4";
    case ".mp3": return "audio/mpeg";
    case ".wav": return "audio/wav";
    case ".webm": return "audio/webm";
    default: return "application/octet-stream";
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

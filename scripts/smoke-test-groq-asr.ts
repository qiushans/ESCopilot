import { basename, extname, resolve } from "node:path";
import { readFileSync } from "node:fs";
import dotenv from "dotenv";
import { GroqASRProvider, buildASRPrompt, type ASRLanguage } from "@escopilot/asr-router";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

async function main(): Promise<void> {
  const filePath = process.env.ESCOPILOT_ASR_TEST_FILE;
  if (!filePath) {
    console.log("Set ESCOPILOT_ASR_TEST_FILE to a local wav/m4a/mp3 file, ideally 10-15 seconds long.");
    process.exit(2);
  }

  const provider = new GroqASRProvider({
    apiKey: process.env.GROQ_API_KEY || undefined,
    model: "whisper-large-v3-turbo",
    timeoutMs: Number(process.env.GROQ_ASR_TIMEOUT_MS ?? "30000"),
  });
  const language = parseLanguage(process.env.ESCOPILOT_ASR_TEST_LANGUAGE);
  const transcript = await provider.transcribe({
    sessionId: "groq-asr-smoke",
    speaker: "remote",
    source: "imported",
    mimeType: mimeTypeForPath(filePath),
    fileName: basename(filePath),
    data: readFileSync(filePath),
    language,
    prompt: buildASRPrompt({ mode: "builder" }),
  });

  if (!transcript.text.trim()) throw new Error("Groq ASR returned empty transcript text");

  console.log("provider", provider.id);
  console.log("model", "whisper-large-v3-turbo");
  console.log("language", transcript.language);
  console.log("transcript", transcript.text);
  if (transcript.segments.length) {
    console.log("segments");
    for (const segment of transcript.segments) {
      console.log(JSON.stringify({ startMs: segment.startMs, endMs: segment.endMs, text: segment.text }));
    }
  }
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

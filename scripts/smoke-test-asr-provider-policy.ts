import { defaultASRProvider, requiresGroqConfirmation } from "@escopilot/shared";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function main(): void {
  assert(defaultASRProvider("builder", false) === "groq-whisper-large-v3-turbo", "builder should default to Groq turbo");
  assert(defaultASRProvider("general", false) === "groq-whisper-large-v3-turbo", "general should default to Groq turbo");
  assert(defaultASRProvider("doctor", true) === "local-qwen3-asr", "doctor should default to local ASR when enabled");
  assert(defaultASRProvider("lawyer", true) === "local-qwen3-asr", "lawyer should default to local ASR when enabled");
  assert(defaultASRProvider("accountant", true) === "local-qwen3-asr", "accountant should default to local ASR when enabled");
  assert(requiresGroqConfirmation("doctor", "groq-whisper-large-v3-turbo"), "doctor using Groq should require confirmation");
  assert(!requiresGroqConfirmation("doctor", "groq-whisper-large-v3-turbo", new Date().toISOString()), "confirmation should persist for session");
  assert(!requiresGroqConfirmation("builder", "groq-whisper-large-v3-turbo"), "builder should not require Groq confirmation");
  assert(!requiresGroqConfirmation("lawyer", "local-qwen3-asr"), "local ASR should not require Groq confirmation");

  console.log(JSON.stringify({ ok: true, providerPolicy: "passed" }, null, 2));
}

main();

import { resolve } from "node:path";
import dotenv from "dotenv";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import type { TranscriptSegment } from "@escopilot/shared";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const router = new ModelRouter(settingsFromEnv());
  const now = new Date().toISOString();
  const recentTranscript: TranscriptSegment[] = [
    {
      id: "reply-six-1",
      sessionId: "reply-six-smoke",
      speaker: "remote",
      source: "manual",
      language: "en",
      text: "We need to issue a variation for the additional electrical work, and it may affect the completion date and final invoice.",
      createdAt: now,
    },
    {
      id: "reply-six-2",
      sessionId: "reply-six-smoke",
      speaker: "user",
      source: "manual",
      language: "en",
      text: "Please send the quote and timing impact in writing before I approve anything.",
      createdAt: now,
    },
  ];

  const result = await router.run({
    sessionId: "reply-six-smoke",
    mode: "builder",
    taskType: "reply_options",
    provider: "home-qwen-llamacpp",
    allowCloudFallback: false,
    allowThinking: false,
    meetingGoalZh: "Generate six practical English replies for a builder variation discussion.",
    recentTranscript,
    userInstruction: "Return exactly 6 reply_options. Cover clarify, conservative, firm, progress, written confirmation, and cost/timeline/risk detail question.",
  });

  assert(result.resultSource === "provider" || result.resultSource === "provider_partial", `Expected provider result, got ${result.resultSource ?? "missing"}.`);
  assert(result.reply_options.length === 6, `Expected exactly 6 replies, got ${result.reply_options.length}.`);
  assert(result.reply_options.every((reply) => reply.english.trim()), "Every reply must have non-empty English text.");
  assert(result.reply_options.every((reply) => !("copyButton" in reply)), "Reply data should not require per-card Copy buttons.");
  assert(result.reply_options.every((reply) => !reply.tone || ["clarify", "conservative", "neutral", "firm", "progress"].includes(reply.tone)), "Reply tones were not normalized.");

  console.log(JSON.stringify({
    ok: true,
    providerId: result.providerId,
    resultSource: result.resultSource,
    replyCount: result.reply_options.length,
    replies: result.reply_options,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { resolve } from "node:path";
import dotenv from "dotenv";
import { MemoryStore } from "@escopilot/memory";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import type { TranscriptSegment } from "@escopilot/shared";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

async function main(): Promise<void> {
  const settings = settingsFromEnv();
  const memory = new MemoryStore({
    dbPath: resolve(process.cwd(), settings.storageDir, "escopilot.db"),
    encryptionSecret: process.env.ESCOPILOT_MEMORY_KEY,
  });
  try {
    const session = memory.createSession({
      mode: "builder",
      title: "Segment translation smoke",
      meetingGoalZh: "Test per-segment Chinese translation.",
      localAsrEnabled: settings.localAsrEnabled,
    });
    const original = memory.addTranscript({
      sessionId: session.id,
      speaker: "remote",
      source: "manual",
      language: "en",
      text: "We need to issue a variation for the additional electrical work.",
    });

    const router = new ModelRouter(settings);
    const result = await router.run({
      sessionId: session.id,
      mode: session.mode,
      taskType: "segment_translation",
      provider: "home-qwen-llamacpp",
      allowCloudFallback: false,
      allowThinking: false,
      meetingGoalZh: session.meetingGoalZh,
      rollingSummaryZh: session.rollingSummaryZh,
      recentTranscript: [original],
      relevantMemory: memory.getRelevantMemory(session.id, 4),
      userInstruction: "Translate the supplied segment to Chinese and preserve segment_id exactly.",
    });

    const translation = result.translations?.find((item) => item.segment_id === original.id);
    if (!translation?.zh.trim()) {
      throw new Error("Translation smoke failed: Chinese translation is empty or missing.");
    }
    const updated = memory.updateTranscriptTranslation(original.id, translation.zh.trim());
    assertTranslated(original, updated);
    console.log(JSON.stringify({ providerId: result.providerId, resultSource: result.resultSource, original, translated: updated }, null, 2));
  } finally {
    memory.close();
  }
}

function assertTranslated(original: TranscriptSegment, updated: TranscriptSegment | undefined): void {
  const errors: string[] = [];
  if (!updated) errors.push("updated segment not found");
  if (updated && updated.text !== original.text) errors.push("original transcript text changed");
  if (!updated?.zhTranslation?.trim()) errors.push("zhTranslation was not saved");
  if (errors.length) throw new Error(`Translation smoke assertions failed: ${errors.join("; ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

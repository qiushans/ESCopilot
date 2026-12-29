import { resolve } from "node:path";
import dotenv from "dotenv";
import { MemoryStore } from "@escopilot/memory";
import { ModelRouter, normalizeZhTranslation, settingsFromEnv } from "@escopilot/model-router";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const settings = settingsFromEnv();
  const memory = new MemoryStore({
    dbPath: resolve(process.cwd(), settings.storageDir, "escopilot.db"),
    encryptionSecret: process.env.ESCOPILOT_MEMORY_KEY,
  });
  try {
    const session = memory.createSession({
      mode: "builder",
      title: "Translation prefix smoke",
      meetingGoalZh: "Verify transcript translation does not include speaker metadata.",
      localAsrEnabled: settings.localAsrEnabled,
    });
    const segment = memory.addTranscript({
      sessionId: session.id,
      speaker: "remote",
      source: "manual",
      language: "en",
      text: "We need to issue a variation.",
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
      recentTranscript: [segment],
      relevantMemory: memory.getRelevantMemory(session.id, 4),
      userInstruction: "Translate only the spoken sentence. Do not include speaker labels, REMOTE, 对方, timestamps, or badges.",
    });

    const translation = result.translations?.find((item) => item.segment_id === segment.id);
    const cleaned = normalizeZhTranslation(translation?.zh ?? "");
    assert(result.resultSource === "provider" || result.resultSource === "provider_partial", `Translation result source was ${result.resultSource ?? "missing"}.`);
    assert(cleaned.trim(), "Chinese translation is empty.");
    assert(!/(远程|REMOTE|对方)\s*[:：]?/i.test(cleaned), `Translation still contains speaker metadata: ${cleaned}`);
    const updated = memory.updateTranscriptTranslation(segment.id, cleaned);
    assert(updated?.text === segment.text, "Original transcript text changed.");
    assert(updated?.speaker === "remote", "Speaker metadata was not preserved separately.");
    assert(updated?.zhTranslation === cleaned, "Cleaned translation was not saved.");

    console.log(JSON.stringify({
      ok: true,
      providerId: result.providerId,
      resultSource: result.resultSource,
      speakerBadge: "对方",
      original: segment.text,
      zhTranslation: cleaned,
    }, null, 2));
  } finally {
    memory.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

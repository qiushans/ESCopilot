import { resolve } from "node:path";
import dotenv from "dotenv";
import { MemoryStore } from "@escopilot/memory";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import { meetingSummaryHasContent, normalizeMeetingSummaryResponse, type ModelTaskResponse } from "@escopilot/shared";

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
      title: "Decisions and tasks summary smoke",
      meetingGoalZh: "Summarize a builder meeting with explicit approval boundaries.",
      localAsrEnabled: settings.localAsrEnabled,
    });
    memory.addTranscript({ sessionId: session.id, speaker: "remote", source: "manual", language: "en", text: "We need to issue a variation." });
    memory.addTranscript({ sessionId: session.id, speaker: "remote", source: "manual", language: "en", text: "Please send the written quote before approval." });
    memory.addTranscript({ sessionId: session.id, speaker: "user", source: "manual", language: "en", text: "We will not approve verbally today." });

    const router = new ModelRouter(settings);
    const output = await router.run({
      sessionId: session.id,
      mode: session.mode,
      taskType: "meeting_summary",
      provider: "home-qwen-llamacpp",
      allowCloudFallback: false,
      allowThinking: false,
      meetingGoalZh: session.meetingGoalZh,
      recentTranscript: memory.getTranscript(session.id),
      relevantMemory: memory.getRelevantMemory(session.id, 12),
      userInstruction: "Do not draft follow-up emails. Return decisions and tasks only when explicit. Include Chinese and English where possible.",
    }) as ModelTaskResponse;

    assert(output.resultSource === "provider" || output.resultSource === "provider_partial", `Summary result source was ${output.resultSource ?? "missing"}.`);
    const normalized = normalizeMeetingSummaryResponse(output);
    assert(meetingSummaryHasContent(normalized), "Normalized meeting summary has no useful content.");
    assert(normalized.session_summary_zh.trim(), "session_summary_zh is empty.");
    assert(Array.isArray(normalized.decisions), "decisions is not an array.");
    assert(Array.isArray(normalized.tasks), "tasks is not an array.");

    const saved = memory.saveSessionSummary({
      sessionId: session.id,
      sessionSummaryZh: normalized.session_summary_zh,
      sessionSummaryEn: normalized.session_summary_en,
      keyPointsZh: normalized.key_points_zh,
      decisions: normalized.decisions,
      decisionsMade: normalized.decisions_made,
      unresolvedQuestionItems: normalized.unresolved_questions,
      unresolvedQuestions: normalized.unresolved_questions.map((item) => item.zh || item.en || "").filter(Boolean),
      riskItems: normalized.risks,
      risks: normalized.risks.map((item) => item.zh || item.en || "").filter(Boolean),
      tasks: normalized.tasks,
      actionItems: normalized.action_items,
      providerId: output.providerId,
      resultSource: output.resultSource,
    });

    console.log(JSON.stringify({
      ok: true,
      providerId: output.providerId,
      resultSource: output.resultSource,
      sessionSummaryZh: saved.sessionSummaryZh,
      decisions: saved.decisions,
      tasks: saved.tasks,
      followupEmailFieldsIgnoredByUi: true,
    }, null, 2));
  } finally {
    memory.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

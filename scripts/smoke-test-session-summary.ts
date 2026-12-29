import { resolve } from "node:path";
import dotenv from "dotenv";
import { MemoryStore } from "@escopilot/memory";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import type { ModelTaskResponse, SessionSummaryRecord, TaskRequest } from "@escopilot/shared";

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
      title: "Session summary smoke",
      meetingGoalZh: "Test end-session summary and follow-up email for a builder variation discussion.",
      localAsrEnabled: settings.localAsrEnabled,
    });
    memory.addTranscript({ sessionId: session.id, speaker: "remote", source: "manual", language: "en", text: "The additional electrical work will need a variation and the cost may change." });
    memory.addTranscript({ sessionId: session.id, speaker: "remote", source: "manual", language: "en", text: "It may also affect the completion date and final invoice." });
    memory.addTranscript({ sessionId: session.id, speaker: "user", source: "manual", language: "en", text: "Please send me a written quote and the timeline impact before I approve anything." });

    const router = new ModelRouter(settings);
    const common: Omit<TaskRequest, "taskType"> = {
      sessionId: session.id,
      mode: "builder",
      provider: "home-qwen-llamacpp",
      allowCloudFallback: false,
      allowThinking: true,
      meetingGoalZh: session.meetingGoalZh,
      recentTranscript: memory.getRecentTranscript(session.id, 30),
      relevantMemory: memory.getRelevantMemory(session.id, 12),
    };
    const summaryResult = await router.run({ ...common, taskType: "meeting_summary", userInstruction: "Create an end-session summary including written quote, timeline impact, and no approval until written confirmation." });
    const emailResult = await router.run({ ...common, taskType: "followup_email", rollingSummaryZh: summaryResult.summary_zh, userInstruction: "Draft a concise follow-up email asking for written quote and timeline impact before approval." });
    const saved = saveSummary(memory, session.id, summaryResult, emailResult);
    assertSummary(saved);
    console.log(JSON.stringify(saved, null, 2));
  } finally {
    memory.close();
  }
}

function saveSummary(memory: MemoryStore, sessionId: string, summaryResult: ModelTaskResponse, emailResult: ModelTaskResponse): SessionSummaryRecord {
  return memory.saveSessionSummary({
    sessionId,
    sessionSummaryZh: summaryResult.summary_zh,
    sessionSummaryEn: summaryResult.summary_en,
    keyPointsZh: summaryResult.key_points_zh ?? [],
    decisionsMade: summaryResult.decisions_made ?? [],
    unresolvedQuestions: summaryResult.unresolved_questions ?? [],
    risks: summaryResult.risks ?? (summaryResult.risk_notes_zh ? [summaryResult.risk_notes_zh] : []),
    actionItems: summaryResult.action_items ?? emailResult.action_items ?? [],
    followupEmailEn: emailResult.followup_email_en ?? summaryResult.followup_email_en,
    followupEmailZh: emailResult.followup_email_zh ?? summaryResult.followup_email_zh,
    providerId: summaryResult.providerId,
    resultSource: summaryResult.resultSource,
  });
}

function assertSummary(summary: SessionSummaryRecord): void {
  const errors: string[] = [];
  const fullText = JSON.stringify(summary).toLowerCase();
  if (!summary.sessionSummaryZh.trim()) errors.push("summary is empty");
  if (!summary.actionItems.length) errors.push("action items are empty");
  if (!summary.followupEmailEn?.trim()) errors.push("follow-up email is empty");
  if (!/written|quote|confirmation/.test(fullText)) errors.push("summary/email does not mention written quote or confirmation");
  if (summary.resultSource !== "provider") errors.push(`resultSource is ${summary.resultSource ?? "missing"}`);
  if (/mock|模拟输出/.test(fullText)) errors.push("output contains mock marker");
  if (errors.length) throw new Error(`Session summary smoke assertions failed: ${errors.join("; ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

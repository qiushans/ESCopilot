import { resolve } from "node:path";
import dotenv from "dotenv";
import { MemoryStore } from "@escopilot/memory";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import { meetingSummaryHasContent, normalizeMeetingSummaryResponse, type ModelTaskResponse, type SessionRecord, type SessionSummaryRecord, type TranscriptSegment } from "@escopilot/shared";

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
      title: "End Session summary smoke",
      meetingGoalZh: "Finalize a builder meeting about an electrical work variation.",
      localAsrEnabled: settings.localAsrEnabled,
    });
    memory.addTranscript({ sessionId: session.id, speaker: "remote", source: "manual", language: "en", text: "We need to issue a variation for the additional electrical work." });
    memory.addTranscript({ sessionId: session.id, speaker: "remote", source: "manual", language: "en", text: "It may affect the completion date and the final invoice." });
    memory.addTranscript({ sessionId: session.id, speaker: "user", source: "manual", language: "en", text: "Please send the variation in writing with the price and timing impact before I approve it." });

    const router = new ModelRouter(settings);
    const transcript = memory.getTranscript(session.id, 5000);
    const saved = await finalizeSessionSummary(memory, router, session, transcript);
    assertSummary(saved);
    console.log(JSON.stringify({ status: "complete", summary: saved }, null, 2));
  } finally {
    memory.close();
  }
}

async function finalizeSessionSummary(memory: MemoryStore, router: ModelRouter, session: SessionRecord, transcript: TranscriptSegment[]): Promise<SessionSummaryRecord> {
  if (!transcript.some((segment) => segment.text.trim())) throw new Error("No transcript available; cannot generate summary.");
  const output = await router.run({
    sessionId: session.id,
    mode: session.mode,
    taskType: "meeting_summary",
    provider: "home-qwen-llamacpp",
    allowCloudFallback: false,
    allowThinking: false,
    meetingGoalZh: session.meetingGoalZh,
    rollingSummaryZh: session.rollingSummaryZh,
    recentTranscript: transcript,
    relevantMemory: memory.getRelevantMemory(session.id, 12),
    userInstruction: "Produce the final end-session package. Include the variation, additional electrical work, completion date impact, final invoice impact, written approval, action items, and English and Chinese follow-up email drafts.",
  });
  if (output.resultSource !== "provider") throw new Error(`Summary generation failed: ${output.providerError ?? output.resultSource ?? "unknown result source"}`);
  return saveSummary(memory, session.id, output);
}

function saveSummary(memory: MemoryStore, sessionId: string, output: ModelTaskResponse): SessionSummaryRecord {
  const normalized = normalizeMeetingSummaryResponse(output);
  if (!meetingSummaryHasContent(normalized) || !normalized.session_summary_zh.trim()) {
    console.error(JSON.stringify({ output, normalized }, null, 2));
    throw new Error("Summary generation failed: model returned empty summary.");
  }
  if (!normalized.followup_email_en.trim() || !normalized.followup_email_zh.trim()) throw new Error("Summary generation failed: follow-up email drafts are missing.");
  return memory.saveSessionSummary({
    sessionId,
    sessionSummaryZh: normalized.session_summary_zh,
    sessionSummaryEn: normalized.session_summary_en,
    keyPointsZh: normalized.key_points_zh,
    decisionsMade: normalized.decisions_made,
    unresolvedQuestions: normalized.unresolved_questions,
    risks: normalized.risks,
    actionItems: normalized.action_items,
    followupEmailEn: normalized.followup_email_en,
    followupEmailZh: normalized.followup_email_zh,
    providerId: output.providerId,
    resultSource: output.resultSource,
  });
}

function assertSummary(summary: SessionSummaryRecord): void {
  const errors: string[] = [];
  const fullText = JSON.stringify(summary).toLowerCase();
  if (!summary.sessionSummaryZh.trim()) errors.push("session_summary_zh is empty");
  if (!Array.isArray(summary.actionItems)) errors.push("action_items is not an array");
  if (!summary.followupEmailEn?.trim()) errors.push("followup_email_en is empty");
  if (!summary.followupEmailZh?.trim()) errors.push("followup_email_zh is empty");
  if (summary.resultSource !== "provider") errors.push(`resultSource is ${summary.resultSource ?? "missing"}`);
  if (/mock|模拟输出/.test(fullText)) errors.push("output contains mock marker");
  if (errors.length) throw new Error(`End Session summary smoke assertions failed: ${errors.join("; ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

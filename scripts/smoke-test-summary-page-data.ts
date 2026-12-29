import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { MemoryStore } from "@escopilot/memory";
import { buildSummaryPageData, normalizeMeetingSummaryResponse, selectLiveKeyPoints, selectLiveSummaryText, type ModelTaskResponse } from "@escopilot/shared";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const smokeDir = join(process.cwd(), "storage", "smoke-summary-page-data");
if (existsSync(smokeDir)) rmSync(smokeDir, { recursive: true, force: true });
mkdirSync(smokeDir, { recursive: true });

const memory = new MemoryStore({ dbPath: join(smokeDir, "summary-page-data.db") });
try {
  const session = memory.createSession({ mode: "builder", title: "Summary page data smoke" });
  const transcript = memory.addTranscript({
    sessionId: session.id,
    speaker: "remote",
    source: "manual",
    language: "en",
    text: "Please send the written quote before approval.",
    zhTranslation: "请在批准前发送书面报价。",
  });
  memory.addLiveSummaryItem({
    sessionId: session.id,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "需要书面报价后再批准。",
    summary_en: "Written quote is needed before approval.",
    key_points_zh: ["不要口头批准。"],
    key_points_en: ["Do not approve verbally."],
    risk_level: "medium",
    key_terms: [{ term: "written quote", explanation_zh: "书面报价。", explanation_en: "A quote in writing." }],
  });
  memory.addLiveSummaryItem({
    sessionId: session.id,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "变更可能影响最终发票。",
    summary_en: "The variation may affect the final invoice.",
    key_points_zh: ["确认发票影响。"],
    key_points_en: ["Confirm invoice impact."],
    risk_level: "low",
    key_terms: [{ term: "invoice", explanation_zh: "发票。", explanation_en: "Invoice." }],
  });
  const modelOutput: ModelTaskResponse = {
    summary_zh: "本次会议讨论了电气工程变更、书面报价和批准边界。",
    summary_en: "The meeting covered electrical variation, written quote, and approval boundaries.",
    key_terms: [],
    risk_level: "medium",
    risk_notes_zh: "不要口头批准。",
    reply_options: [],
    decisions: [{ zh: "暂不口头批准。", en: "Do not approve verbally today." }],
    tasks: [{ task_zh: "要求对方发送书面报价。", task_en: "Ask the other party to send a written quote.", owner: "User", status: "open" }],
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
  };
  const normalized = normalizeMeetingSummaryResponse(modelOutput);
  const summary = memory.saveSessionSummary({
    sessionId: session.id,
    sessionSummaryZh: normalized.session_summary_zh,
    sessionSummaryEn: normalized.session_summary_en,
    keyPointsZh: normalized.key_points_zh,
    decisionsMade: normalized.decisions_made,
    decisions: normalized.decisions,
    unresolvedQuestions: [],
    risks: [],
    actionItems: normalized.action_items,
    tasks: normalized.tasks,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
  });
  const data = buildSummaryPageData({
    session,
    summary,
    liveSummaryTimeline: memory.getLiveSummaryItems(session.id),
    transcript: memory.getTranscript(session.id),
  });

  assert(data.summary?.sessionSummaryZh.trim(), "Session summary should exist.");
  assert(data.liveSummaryTimeline.length === 2, `Expected 2 timeline items, got ${data.liveSummaryTimeline.length}.`);
  assert(data.transcript[0].id === transcript.id, "Transcript was not included.");
  assert(selectLiveSummaryText(data.liveSummaryTimeline[0], "zh").text.includes("书面报价"), "Chinese timeline text did not map.");
  assert(selectLiveSummaryText(data.liveSummaryTimeline[0], "en").text.includes("Written quote"), "English timeline text did not map.");
  assert(selectLiveKeyPoints(data.liveSummaryTimeline[1], "en")[0].includes("invoice"), "English key points did not map.");

  console.log(JSON.stringify({ ok: true, timeline: data.liveSummaryTimeline.length, transcript: data.transcript.length }, null, 2));
} finally {
  memory.close();
}

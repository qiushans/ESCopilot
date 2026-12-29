import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryStore } from "@escopilot/memory";
import { buildSummaryPageData, normalizeMeetingSummaryResponse, renderSummaryMarkdown, renderSummaryText, type ModelTaskResponse } from "@escopilot/shared";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const smokeDir = join(process.cwd(), "storage", "smoke-export-summary");
if (existsSync(smokeDir)) rmSync(smokeDir, { recursive: true, force: true });
mkdirSync(smokeDir, { recursive: true });

const memory = new MemoryStore({ dbPath: join(smokeDir, "export-summary.db") });
try {
  const session = memory.createSession({ mode: "builder", title: "Export summary smoke" });
  memory.addTranscript({
    sessionId: session.id,
    speaker: "remote",
    source: "manual",
    language: "en",
    text: "We need to issue a variation. Please send the written quote before approval.",
    zhTranslation: "我们需要发出变更。请在批准前发送书面报价。",
  });
  memory.addLiveSummaryItem({
    sessionId: session.id,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "讨论了变更和书面报价。",
    summary_en: "Discussed variation and written quote.",
    key_points_zh: ["批准前需要书面报价。"],
    key_points_en: ["Written quote is needed before approval."],
    risk_level: "medium",
    risk_notes_zh: "避免口头批准。",
    key_terms: [{ term: "variation", explanation_zh: "工程变更。", explanation_en: "Construction change." }],
    sourceTranscriptStartMs: 32000,
    sourceTranscriptEndMs: 48000,
  });
  memory.addLiveSummaryItem({
    sessionId: session.id,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "最终发票可能变化。",
    summary_en: "The final invoice may change.",
    key_points_zh: ["确认发票影响。"],
    key_points_en: ["Confirm invoice impact."],
    risk_level: "low",
    key_terms: [{ term: "invoice", explanation_zh: "发票。", explanation_en: "Invoice." }],
    sourceTranscriptStartMs: 48000,
    sourceTranscriptEndMs: 64000,
  });
  const output: ModelTaskResponse = {
    summary_zh: "会议讨论了变更、书面报价和最终发票影响。",
    summary_en: "The meeting covered variation, written quote, and final invoice impact.",
    key_terms: [],
    risk_level: "medium",
    risk_notes_zh: "",
    reply_options: [],
    decisions: [{ zh: "暂不口头批准。", en: "Do not approve verbally today." }],
    tasks: [{ task_zh: "要求发送书面报价。", task_en: "Ask for written quote.", owner: "User", status: "open" }],
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
  };
  const normalized = normalizeMeetingSummaryResponse(output);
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
  const markdown = renderSummaryMarkdown(data, "en");
  const text = renderSummaryText(data, "en");
  const markdownPath = join(smokeDir, "summary.md");
  const textPath = join(smokeDir, "summary.txt");
  writeFileSync(markdownPath, markdown, "utf8");
  writeFileSync(textPath, text, "utf8");

  assert(markdown.includes("Live Summary Timeline") || markdown.includes("实时大意时间线"), "Markdown missing live summary timeline.");
  assert(markdown.includes("Discussed variation") && markdown.includes("The final invoice may change"), "Markdown missing timeline items.");
  assert(markdown.includes("Full Transcript"), "Markdown missing Full Transcript.");
  assert(text.includes("LIVE SUMMARY TIMELINE"), "TXT missing live summary section.");
  assert(text.includes("Discussed variation") && text.includes("The final invoice may change"), "TXT missing timeline items.");

  console.log(JSON.stringify({ ok: true, markdownPath, textPath }, null, 2));
} finally {
  memory.close();
}

import { normalizeMeetingSummaryResponse, type ModelTaskResponse } from "@escopilot/shared";

type SummaryLanguage = "zh" | "en";
type Bilingual = { zh?: string; en?: string };
type Task = { task_zh?: string; task_en?: string; owner?: string; due_date?: string; status?: string };

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function pickBilingual(item: Bilingual, language: SummaryLanguage): { text: string; fallback: boolean } {
  if (language === "zh") return item.zh ? { text: item.zh, fallback: false } : { text: item.en ?? "", fallback: Boolean(item.en) };
  return item.en ? { text: item.en, fallback: false } : { text: item.zh ?? "", fallback: Boolean(item.zh) };
}

function pickTask(item: Task, language: SummaryLanguage): { text: string; fallback: boolean } {
  if (language === "zh") return item.task_zh ? { text: item.task_zh, fallback: false } : { text: item.task_en ?? "", fallback: Boolean(item.task_en) };
  return item.task_en ? { text: item.task_en, fallback: false } : { text: item.task_zh ?? "", fallback: Boolean(item.task_zh) };
}

const normalized = normalizeMeetingSummaryResponse({
  summary_zh: "讨论了变更报价和口头批准边界。",
  summary_en: "The meeting covered a variation quote and verbal approval boundaries.",
  key_terms: [],
  risk_level: "low",
  risk_notes_zh: "",
  reply_options: [],
  decisions_made: ["今天不做口头批准。"],
  action_items: [{
    action_zh: "要求对方发送书面报价。",
    action_en: "Ask the other party to send a written quote.",
    owner: "User",
    due_date: "Before approval",
    status: "open",
  }],
  risks: ["口头批准可能造成费用争议。"],
  unresolved_questions: ["报价是否包含工期影响？"],
} satisfies ModelTaskResponse);

assert(normalized.session_summary_zh.includes("变更"), "Chinese summary did not normalize.");
assert(normalized.session_summary_en?.includes("variation"), "English summary did not normalize.");
assert(normalized.decisions.length === 1, "decisions_made did not map to decisions.");
assert(normalized.tasks.length === 1, "action_items did not map to tasks.");
assert(normalized.risks[0]?.zh?.includes("口头批准"), "string risks did not map to bilingual risk objects.");
assert(normalized.unresolved_questions[0]?.zh?.includes("报价"), "string unresolved questions did not map to bilingual objects.");
assert(pickBilingual(normalized.decisions[0]!, "zh").text === "今天不做口头批准。", "ZH decision selection failed.");
assert(pickBilingual({ zh: "只有中文" }, "en").fallback, "English fallback badge should be needed when English is missing.");
assert(pickTask(normalized.tasks[0]!, "en").text === "Ask the other party to send a written quote.", "EN task selection failed.");

console.log(JSON.stringify({
  ok: true,
  zhSummary: normalized.session_summary_zh,
  enSummary: normalized.session_summary_en,
  decisions: normalized.decisions,
  tasks: normalized.tasks,
  risks: normalized.risks,
  unresolvedQuestions: normalized.unresolved_questions,
}, null, 2));

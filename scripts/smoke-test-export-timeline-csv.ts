import { renderTimelineCsv, type SummaryHistoryItem } from "@escopilot/shared";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const items: SummaryHistoryItem[] = [
  {
    id: "timeline-a",
    sessionId: "session-a",
    createdAt: "2026-05-23T10:00:00.000Z",
    sourceTranscriptStartMs: 32000,
    sourceTranscriptEndMs: 48000,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "讨论了变更。",
    summary_en: "Discussed variation.",
    key_points_zh: ["需要书面报价。"],
    risk_level: "medium",
    risk_notes_zh: "避免口头批准。",
    key_terms: [{ term: "variation", explanation_zh: "工程变更。", explanation_en: "Construction change." }],
  },
  {
    id: "timeline-b",
    sessionId: "session-a",
    createdAt: "2026-05-23T10:00:10.000Z",
    sourceTranscriptStartMs: 48000,
    sourceTranscriptEndMs: 64000,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "讨论了最终发票。",
    summary_en: "Discussed final invoice.",
    key_points_zh: ["确认费用影响。"],
    risk_level: "low",
    key_terms: [{ term: "invoice", explanation_zh: "发票。", explanation_en: "Invoice." }],
  },
];

const csv = renderTimelineCsv(items);
const lines = csv.split(/\r?\n/);

assert(lines[0].includes("session_id") && lines[0].includes("time_start") && lines[0].includes("summary_zh"), "CSV header missing required columns.");
assert(lines.length === 3, `Expected header + 2 rows, got ${lines.length}.`);
assert(csv.includes("Discussed variation."), "CSV missing first item.");
assert(csv.includes("invoice"), "CSV missing key terms.");

console.log(JSON.stringify({ ok: true, rows: lines.length - 1 }, null, 2));

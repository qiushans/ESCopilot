import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { MemoryStore } from "@escopilot/memory";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const smokeDir = join(process.cwd(), "storage", "smoke-summary-history-persist");
if (existsSync(smokeDir)) rmSync(smokeDir, { recursive: true, force: true });
mkdirSync(smokeDir, { recursive: true });
const dbPath = join(smokeDir, "summary-history-persist.db");

let sessionId = "";
{
  const memory = new MemoryStore({ dbPath });
  const session = memory.createSession({ mode: "builder", title: "Persisted summary history smoke" });
  sessionId = session.id;
  memory.addLiveSummaryItem({
    sessionId,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "第一条实时大意。",
    summary_en: "First live summary.",
    key_points_zh: ["第一点"],
    key_points_en: ["First point"],
    risk_level: "low",
    risk_notes_zh: "低风险。",
    risk_notes_en: "Low risk.",
    key_terms: [{ term: "variation", explanation_zh: "变更。", explanation_en: "A change request.", category: "business" }],
    sourceTranscriptStartMs: 0,
    sourceTranscriptEndMs: 8000,
    sourceTranscriptPreview: "We need to issue a variation.",
  });
  memory.addLiveSummaryItem({
    sessionId,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "第二条实时大意。",
    summary_en: "Second live summary.",
    key_points_zh: ["第二点"],
    key_points_en: ["Second point"],
    risk_level: "medium",
    risk_notes_zh: "需要书面确认。",
    risk_notes_en: "Written confirmation is needed.",
    key_terms: [{ term: "invoice", explanation_zh: "发票。", explanation_en: "Invoice.", category: "business" }],
    sourceTranscriptStartMs: 8000,
    sourceTranscriptEndMs: 16000,
    sourceTranscriptPreview: "It may affect the final invoice.",
  });
  memory.close();
}

const reopened = new MemoryStore({ dbPath });
try {
  const items = reopened.getLiveSummaryItems(sessionId);
  assert(items.length === 2, `Expected 2 persisted items, got ${items.length}.`);
  assert(items[0].summary_zh.includes("第一条"), "First summary was not restored.");
  assert(items[1].summary_zh.includes("第二条"), "Second summary was not restored.");
  assert(items[0].createdAt <= items[1].createdAt, "Summary history is not chronological.");
  assert(items[0].key_terms?.[0]?.term === "variation", "Key terms were not restored.");
  console.log(JSON.stringify({ ok: true, sessionId, count: items.length, latest: items.at(-1)?.summary_zh }, null, 2));
} finally {
  reopened.close();
}

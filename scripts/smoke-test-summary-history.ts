import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { MemoryStore } from "@escopilot/memory";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const smokeDir = join(process.cwd(), "storage", "smoke-summary-history");
if (existsSync(smokeDir)) rmSync(smokeDir, { recursive: true, force: true });
mkdirSync(smokeDir, { recursive: true });

const memory = new MemoryStore({ dbPath: join(smokeDir, "summary-history.db") });

try {
  const session = memory.createSession({
    mode: "builder",
    title: "Summary history smoke",
    meetingGoalZh: "Verify live summary history append behavior.",
  });

  const segmentA = memory.addTranscript({
    sessionId: session.id,
    speaker: "remote",
    source: "manual",
    language: "en",
    text: "We need to issue a variation for additional electrical work.",
    startMs: 0,
    endMs: 8000,
  });

  const itemA = memory.addLiveSummaryItem({
    sessionId: session.id,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "A：对方提出额外电气工程需要变更。",
    summary_en: "A: The other party raised a variation for electrical work.",
    key_points_zh: ["需要确认变更范围。"],
    risk_level: "medium",
    risk_notes_zh: "可能影响费用。",
    sourceTranscriptStartMs: segmentA.startMs,
    sourceTranscriptEndMs: segmentA.endMs,
    sourceTranscriptPreview: segmentA.text,
  });

  const segmentB = memory.addTranscript({
    sessionId: session.id,
    speaker: "remote",
    source: "manual",
    language: "en",
    text: "It may affect the completion date and final invoice.",
    startMs: 8000,
    endMs: 16000,
  });

  const itemB = memory.addLiveSummaryItem({
    sessionId: session.id,
    providerId: "home-qwen-llamacpp",
    resultSource: "provider",
    summary_zh: "B：变更可能影响完工日期和最终发票。",
    summary_en: "B: The variation may affect completion and the invoice.",
    key_points_zh: ["需要书面确认费用和工期。"],
    risk_level: "medium",
    risk_notes_zh: "不要只口头批准。",
    sourceTranscriptStartMs: segmentB.startMs,
    sourceTranscriptEndMs: segmentB.endMs,
    sourceTranscriptPreview: segmentB.text,
  });

  const history = memory.getLiveSummaryItems(session.id);

  assert(history.length === 2, `Expected 2 summary history items, got ${history.length}.`);
  assert(history[0].id === itemA.id, "First history item was not preserved as A.");
  assert(history[1].id === itemB.id, "Latest history item was not B.");
  assert(history[0].summary_zh.includes("A："), "Previous summary A was overwritten or missing.");
  assert(history[1].summary_zh.includes("B："), "Latest summary B is missing.");
  assert(history.every((item, index, items) => index === 0 || items[index - 1].createdAt <= item.createdAt), "History is not chronological.");

  console.log(JSON.stringify({
    ok: true,
    sessionId: session.id,
    historyLength: history.length,
    latestSummary: history.at(-1)?.summary_zh,
    chronological: true,
  }, null, 2));
} finally {
  memory.close();
}

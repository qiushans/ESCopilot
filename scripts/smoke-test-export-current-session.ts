import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { MemoryStore, exportCurrentSessionReadable } from "@escopilot/memory";

const dir = path.join(process.cwd(), "storage", "smoke-export-current-session");
const dbPath = path.join(dir, "current.db");
const exportDir = path.join(dir, "exports");
rmSync(dir, { recursive: true, force: true });

const memory = new MemoryStore({ dbPath, encryptionSecret: "current-session-key" });
const session = memory.createSession({ mode: "builder", title: "Export Current Session Fixture" });
memory.addTranscript({
  sessionId: session.id,
  speaker: "remote",
  source: "manual",
  language: "en",
  text: "We need a written variation before approval.",
  zhTranslation: "批准前需要书面变更。",
});
memory.addLiveSummaryItem({
  sessionId: session.id,
  providerId: "home-qwen-llamacpp",
  resultSource: "provider",
  summary_zh: "对方提出变更，需要书面确认。",
  key_points_zh: ["需要书面报价", "不要口头批准"],
  risk_level: "medium",
  risk_notes_zh: "口头批准可能导致费用争议。",
});
memory.saveSessionSummary({
  sessionId: session.id,
  sessionSummaryZh: "会议讨论了额外工程变更和审批要求。",
  sessionSummaryEn: "The meeting discussed a variation and approval requirements.",
  keyPointsZh: ["书面变更", "审批前确认"],
  decisionsMade: ["暂不口头批准"],
  decisions: [{ zh: "暂不口头批准", en: "Do not approve verbally today." }],
  unresolvedQuestions: [],
  risks: ["费用争议"],
  actionItems: [{ action_zh: "要求对方发送书面报价", action_en: "Ask for a written quote.", owner: "User", status: "open" }],
  tasks: [{ task_zh: "要求对方发送书面报价", task_en: "Ask for a written quote.", owner: "User", status: "open" }],
});

const outputs = ["markdown", "txt", "html"].map((format) => exportCurrentSessionReadable({
  memory,
  sessionId: session.id,
  format: format as "markdown" | "txt" | "html",
  exportDir,
  language: "zh",
}));

for (const output of outputs) {
  if (!existsSync(output.path)) throw new Error(`Missing export ${output.path}`);
  const content = readFileSync(output.path, "utf8");
  if (content.includes("v1:")) throw new Error(`Encrypted payload leaked into ${output.path}`);
  if (!content.includes("书面变更") && !content.includes("written variation")) throw new Error(`Readable content missing from ${output.path}`);
}

memory.close();
console.log(JSON.stringify(outputs, null, 2));
console.log("smoke:export:current-session passed");

import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { MemoryStore, exportAllSessionsReadable } from "@escopilot/memory";

const dir = path.join(process.cwd(), "storage", "smoke-export-all-sessions");
const dbPath = path.join(dir, "all.db");
const exportDir = path.join(dir, "exports");
rmSync(dir, { recursive: true, force: true });

const memory = new MemoryStore({ dbPath, encryptionSecret: "all-sessions-key" });
const first = memory.createSession({ mode: "general", title: "First exported session" });
const second = memory.createSession({ mode: "builder", title: "Second exported session" });

for (const session of [first, second]) {
  memory.addTranscript({
    sessionId: session.id,
    speaker: "remote",
    source: "manual",
    language: "en",
    text: `Transcript for ${session.title}`,
    zhTranslation: `${session.title} 的中文转写。`,
  });
  memory.saveSessionSummary({
    sessionId: session.id,
    sessionSummaryZh: `${session.title} 的总结。`,
    keyPointsZh: [],
    decisionsMade: [],
    unresolvedQuestions: [],
    risks: [],
    actionItems: [],
  });
}

const result = exportAllSessionsReadable({ memory, format: "markdown", exportDir, language: "zh" });
if (!existsSync(result.path)) throw new Error("All sessions export was not created.");
const content = readFileSync(result.path, "utf8");
if (content.includes("v1:")) throw new Error("Encrypted payload leaked into all sessions export.");
if (!content.includes("First exported session") || !content.includes("Second exported session")) {
  throw new Error("Combined export did not include both sessions.");
}
memory.close();

console.log(JSON.stringify(result, null, 2));
console.log("smoke:export:all-sessions passed");

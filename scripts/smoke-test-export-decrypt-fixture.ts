import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { MemoryStore, exportCurrentSessionReadable } from "@escopilot/memory";

const root = process.cwd();
const dir = path.join(root, "storage", "smoke-export-decrypt-fixture");
const dbPath = path.join(dir, "fixture.db");
const exportDir = path.join(dir, "exports");
const key = "fixture-memory-key";

rmSync(dir, { recursive: true, force: true });

const memory = new MemoryStore({ dbPath, encryptionSecret: key });
const session = memory.createSession({ mode: "general", title: "Readable decrypt fixture" });
memory.addTranscript({
  sessionId: session.id,
  speaker: "remote",
  source: "manual",
  language: "en",
  text: "Readable transcript text for export.",
  zhTranslation: "用于导出的可读中文翻译。",
});
memory.saveSessionSummary({
  sessionId: session.id,
  sessionSummaryZh: "这是可读的会议总结。",
  keyPointsZh: ["可读内容"],
  decisionsMade: [],
  unresolvedQuestions: [],
  risks: [],
  actionItems: [],
});

const result = exportCurrentSessionReadable({ memory, sessionId: session.id, format: "markdown", exportDir, language: "zh" });
const content = readFileSync(result.path, "utf8");
if (!existsSync(result.path)) throw new Error("Export file was not created.");
if (content.includes("v1:")) throw new Error("Export still contains encrypted v1 payloads.");
if (!content.includes("Readable transcript text for export.")) throw new Error("Decrypted transcript text missing.");
if (!content.includes("这是可读的会议总结。")) throw new Error("Decrypted summary missing.");
memory.close();

const missingKeyMemory = new MemoryStore({ dbPath });
try {
  exportCurrentSessionReadable({ memory: missingKeyMemory, sessionId: session.id, format: "markdown", exportDir, language: "zh" });
  throw new Error("Expected missing memory key export to fail.");
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  if (!message.includes("ESCOPILOT_MEMORY_KEY")) throw err;
} finally {
  missingKeyMemory.close();
}

console.log(JSON.stringify({ path: result.path }, null, 2));
console.log("smoke:export:decrypt-fixture passed");

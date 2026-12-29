import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { MemoryStore } from "@escopilot/memory";

const root = process.cwd();
const dir = path.join(root, "storage", "smoke-emergency-export");
const dbPath = path.join(dir, "emergency.db");
const userProfile = path.join(dir, "user-profile");
const key = "emergency-export-key";
rmSync(dir, { recursive: true, force: true });

const memory = new MemoryStore({ dbPath, encryptionSecret: key });
const session = memory.createSession({ mode: "general", title: "Emergency Export Fixture" });
memory.addTranscript({
  sessionId: session.id,
  speaker: "remote",
  source: "manual",
  language: "en",
  text: "Emergency readable transcript.",
  zhTranslation: "紧急导出的可读转写。",
});
memory.saveSessionSummary({
  sessionId: session.id,
  sessionSummaryZh: "紧急导出的会议总结。",
  keyPointsZh: [],
  decisionsMade: [],
  unresolvedQuestions: [],
  risks: [],
  actionItems: [],
});
memory.close();

const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const result = spawnSync(process.execPath, [tsxCli, "scripts/emergency-export.ts", "--db", dbPath], {
  cwd: root,
  encoding: "utf8",
  env: {
    ...process.env,
    ESCOPILOT_MEMORY_KEY: key,
    USERPROFILE: userProfile,
  },
});

if (result.status !== 0) {
  console.error(result.stdout);
  console.error(result.stderr);
  throw new Error(`Emergency export CLI failed with ${result.status}`);
}

const desktop = path.join(userProfile, "Desktop");
const exportDir = readdirSync(desktop).map((name) => path.join(desktop, name)).find((candidate) => candidate.includes("ESCopilot_EMERGENCY_EXPORT_"));
if (!exportDir) throw new Error("Emergency export folder was not created.");

const required = [
  "ALL_SESSIONS_READABLE.md",
  "ALL_SESSIONS_READABLE.html",
  "ALL_SESSIONS_READABLE.txt",
  path.join("decoded_csv", "transcript_segments_decoded.csv"),
  path.join("decoded_csv", "live_summary_items_decoded.csv"),
  path.join("decoded_csv", "session_summaries_decoded.csv"),
  path.join("decoded_csv", "sessions_decoded.csv"),
];

for (const file of required) {
  const filePath = path.join(exportDir, file);
  if (!existsSync(filePath)) throw new Error(`Missing emergency export file: ${filePath}`);
  const content = readFileSync(filePath, "utf8");
  if (content.includes("v1:")) throw new Error(`Encrypted payload leaked into ${filePath}`);
}

console.log(result.stdout.trim());
console.log(`Emergency export smoke folder: ${exportDir}`);
console.log("smoke:emergency:export passed");

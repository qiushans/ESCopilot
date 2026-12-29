import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import {
  MemoryStore,
  buildReadableAllSessionsData,
  exportDecodedCsvSet,
} from "@escopilot/memory";
import {
  renderAllSessionsHtml,
  renderAllSessionsMarkdown,
  renderAllSessionsText,
} from "@escopilot/shared";

dotenv.config({ path: resolveEnvPath() });

const dbPath = resolveDatabasePath();
const desktop = path.join(process.env.USERPROFILE ?? process.cwd(), "Desktop");
const outputDir = path.join(desktop, `ESCopilot_EMERGENCY_EXPORT_${timestamp()}`);
const backupDbPath = path.join(outputDir, "escopilot.backup.db");
const decodedCsvDir = path.join(outputDir, "decoded_csv");

if (!dbPath || !existsSync(dbPath)) {
  console.error("Could not locate escopilot.db. Pass --db <path> or set ESCOPILOT_STORAGE_DIR.");
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });

void main();

async function main(): Promise<void> {
  const sourceStore = new MemoryStore({ dbPath, encryptionSecret: process.env.ESCOPILOT_MEMORY_KEY });
  try {
    sourceStore.assertCanDecrypt();
    await sourceStore.backupTo(backupDbPath);
  } catch (err) {
    sourceStore.close();
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  sourceStore.close();

  const exportStore = new MemoryStore({ dbPath: backupDbPath, encryptionSecret: process.env.ESCOPILOT_MEMORY_KEY });
  try {
    exportStore.assertCanDecrypt();
    const data = buildReadableAllSessionsData(exportStore);
    const footer = { exportedAt: new Date().toISOString(), exportPath: outputDir };
    writeText(path.join(outputDir, "ALL_SESSIONS_READABLE.md"), renderAllSessionsMarkdown(data, "zh", footer));
    writeText(path.join(outputDir, "ALL_SESSIONS_READABLE.html"), renderAllSessionsHtml(data, "zh", footer));
    writeText(path.join(outputDir, "ALL_SESSIONS_READABLE.txt"), renderAllSessionsText(data, "zh", footer));
    exportDecodedCsvSet({ memory: exportStore, exportDir: outputDir, outputDir: decodedCsvDir, language: "zh" });
    console.log(`Emergency export complete: ${outputDir}`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    exportStore.close();
  }
}

function writeText(filePath: string, content: string): void {
  if (/\bv1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+/.test(content)) {
    throw new Error("Cannot decrypt session records. ESCOPILOT_MEMORY_KEY is missing or invalid.");
  }
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
}

function resolveDatabasePath(): string | undefined {
  const dbArg = argValue("--db");
  const candidates = [
    dbArg ? path.resolve(dbArg) : undefined,
    process.env.ESCOPILOT_STORAGE_DIR ? path.join(resolveMaybeRelative(process.env.ESCOPILOT_STORAGE_DIR), "escopilot.db") : undefined,
    process.env.APPDATA ? path.join(process.env.APPDATA, "ESCopilot", "storage", "escopilot.db") : undefined,
  ].filter(Boolean) as string[];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

function resolveEnvPath(): string {
  const explicit = process.env.ESCOPILOT_ENV_PATH;
  if (explicit && existsSync(explicit)) return explicit;
  const cwdEnv = path.join(process.cwd(), ".env");
  return cwdEnv;
}

function resolveMaybeRelative(value: string): string {
  return path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
}

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { resolveRuntimePaths } from "@escopilot/shared";

dotenv.config({ path: path.join(process.cwd(), ".env") });

const userDataDir = path.join(os.tmpdir(), `escopilot-packaged-config-${Date.now()}`);
const paths = resolveRuntimePaths({ repoRoot: process.cwd(), userDataDir, packaged: true, env: {} });
for (const dir of [paths.dataDir, paths.logsDir, paths.storageDir, paths.audioTempDir, paths.exportDir, path.dirname(paths.settingsPath)]) {
  mkdirSync(dir, { recursive: true });
}
writeFileSync(paths.settingsPath, JSON.stringify({ homeQwen: { baseUrl: "http://127.0.0.1:8080/v1", model: "qwen36-q4km" } }, null, 2), "utf8");

const secrets = [process.env.HOME_LLAMA_API_KEY, process.env.GROQ_API_KEY, process.env.ONLINE_API_KEY].filter((value): value is string => Boolean(value && value.length > 6));
const distRoots = [path.join(process.cwd(), "dist"), path.join(process.cwd(), "apps", "desktop", "dist")].filter(existsSync);
const leaked = secrets.length ? scanForSecrets(distRoots, secrets) : [];

if (!paths.settingsPath.includes(userDataDir)) throw new Error("Packaged settings path did not resolve under userData.");
if (!paths.storageDir.includes(userDataDir)) throw new Error("Packaged storage path did not resolve under userData.");
if (leaked.length) throw new Error(`Secret value appeared in dist output: ${leaked.join(", ")}`);

console.log(JSON.stringify({
  ok: true,
  userDataDir,
  settingsPath: paths.settingsPath,
  logsDir: paths.logsDir,
  storageDir: paths.storageDir,
  audioTempDir: paths.audioTempDir,
  exportDir: paths.exportDir,
  scannedDistRoots: distRoots,
  secretsInDistConfig: false,
}, null, 2));

function scanForSecrets(roots: string[], secretsToFind: string[]): string[] {
  const matches: string[] = [];
  for (const root of roots) scan(root, matches, secretsToFind);
  return matches;
}

function scan(target: string, matches: string[], secretsToFind: string[]): void {
  const stat = statSync(target);
  if (stat.isDirectory()) {
    for (const entry of readdirSync(target)) scan(path.join(target, entry), matches, secretsToFind);
    return;
  }
  if (stat.size > 1024 * 1024) return;
  if (!/\.(json|ya?ml|js|html|css|env|txt)$/i.test(target)) return;
  const text = readFileSync(target, "utf8");
  for (const secret of secretsToFind) {
    if (text.includes(secret)) matches.push(target);
  }
}

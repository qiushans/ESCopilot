import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const zipPath = path.join(root, "release", "ESCopilot-" + JSON.parse(readFileSync("package.json", "utf8")).version + "-win-x64-portable.zip");
const extractRoot = path.join(root, "release", "portable-emergency-command-test");
const portableRoot = path.join(extractRoot, "ESCopilot-portable");
const commandPath = path.join(portableRoot, "ESCopilot Emergency Export.cmd");
const readmePath = path.join(portableRoot, "README_PORTABLE.txt");

const checks = [];
let failed = false;

check("portable zip exists", zipPath, existsSync(zipPath));
if (existsSync(zipPath)) {
  const sizeBytes = statSync(zipPath).size;
  checks.push({ label: "portable zip size > 10MB", path: zipPath, ok: sizeBytes > 10 * 1024 * 1024, sizeBytes });
  if (sizeBytes <= 10 * 1024 * 1024) failed = true;
}

if (!failed) {
  rmSync(extractRoot, { recursive: true, force: true });
  mkdirSync(extractRoot, { recursive: true });
  const expand = spawnSync("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${zipPath.replaceAll("'", "''")}','${extractRoot.replaceAll("'", "''")}')`,
  ], { cwd: root, encoding: "utf8", stdio: "pipe" });
  if (expand.status !== 0) {
    if (expand.stdout) console.error(expand.stdout);
    if (expand.stderr) console.error(expand.stderr);
    check("zip extraction", extractRoot, false);
  } else {
    check("zip extraction", extractRoot, true);
  }
}

if (!failed) {
  check("emergency command included", commandPath, existsSync(commandPath));
  check("portable README included", readmePath, existsSync(readmePath));
  check("real .env excluded", path.join(portableRoot, ".env"), !existsSync(path.join(portableRoot, ".env")));

  const cmd = existsSync(commandPath) ? readFileSync(commandPath, "utf8") : "";
  const readme = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
  check("command uses packaged executable flag", commandPath, /ESCopilot\.exe"?\s+--emergency-export/i.test(cmd));
  check("command logs to emergency-export.log", commandPath, /logs\\emergency-export\.log/i.test(cmd));
  check("command pauses at end", commandPath, /\bpause\b/i.test(cmd));
  check("README documents emergency command", readmePath, /ESCopilot Emergency Export\.cmd/i.test(readme));
  check("README documents memory key requirement", readmePath, /ESCOPILOT_MEMORY_KEY/i.test(readme));
  check("README documents Desktop output", readmePath, /Desktop/i.test(readme) && /ESCopilot_EMERGENCY_EXPORT_/i.test(readme));
  check("no API keys in command", commandPath, !/(HOME_LLAMA_API_KEY|GROQ_API_KEY|ESCOPILOT_MEMORY_KEY)\s*=/.test(cmd));
  check("no real API keys in README", readmePath, !/(sk-[A-Za-z0-9]|gsk_[A-Za-z0-9]|v1:[A-Za-z0-9+/=]+:)/.test(readme));
}

for (const item of checks) {
  const status = item.ok ? "PASS" : "FAIL";
  const size = item.sizeBytes ? ` (${formatBytes(item.sizeBytes)})` : "";
  console.log(`${status} ${item.label}: ${item.path}${size}`);
}

if (failed || checks.some((item) => !item.ok)) {
  console.error("Portable emergency export command smoke failed.");
  process.exit(1);
}

console.log("Portable emergency export command smoke passed.");

function check(label, filePath, ok) {
  checks.push({ label, path: filePath, ok });
  if (!ok) failed = true;
}

function formatBytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { sourceName } from "./prepare-ffmpeg.mjs";

const root = process.cwd();
const zipPath = path.join(root, "release", "ESCopilot-" + JSON.parse(readFileSync("package.json", "utf8")).version + "-win-x64-portable.zip");
const extractRoot = path.join(root, "release", "portable-zip-test");
const portableRoot = path.join(extractRoot, "ESCopilot-portable");

const checks = [];
let failed = false;

check("portable zip exists", zipPath, existsSync(zipPath));
if (existsSync(zipPath)) {
  const sizeBytes = statSync(zipPath).size;
  checks.push({ label: "portable zip size", path: zipPath, ok: sizeBytes > 10 * 1024 * 1024, sizeBytes });
  if (sizeBytes <= 10 * 1024 * 1024) failed = true;
}

if (!failed) {
  assertInside(path.join(root, "release"), extractRoot);
  rmSync(extractRoot, { recursive: true, force: true });
  mkdirSync(extractRoot, { recursive: true });

  const expand = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory('${zipPath.replaceAll("'", "''")}','${extractRoot.replaceAll("'", "''")}')`,
    ],
    { cwd: root, encoding: "utf8", stdio: "pipe" },
  );

  if (expand.status !== 0) {
    if (expand.stdout) console.error(expand.stdout);
    if (expand.stderr) console.error(expand.stderr);
    checks.push({ label: "zip extraction", path: extractRoot, ok: false });
    failed = true;
  } else {
    checks.push({ label: "zip extraction", path: extractRoot, ok: true });
  }
}

if (!failed) {
  check("ESCopilot.exe", path.join(portableRoot, "ESCopilot.exe"), existsSync(path.join(portableRoot, "ESCopilot.exe")));
  const licensePath = path.join(portableRoot, "resources", "EandS-LICENSE.txt");
  if (process.argv.includes("--public")) {
    const bundled = path.join(portableRoot, "resources", sourceName);
    const external = path.join(root, "release", sourceName);
    const dll = path.join(portableRoot, "ffmpeg.dll");
    check("public FFmpeg DLL", dll, existsSync(dll) && createHash("sha256").update(readFileSync(dll)).digest("hex") ===
      "22996d33741bc8eeea2417d739d22b73fe810647303c14b5843196268c8ba4d7");
    check("matching FFmpeg source", bundled, existsSync(bundled) && existsSync(external) &&
      statSync(bundled).size > 10000000 && readFileSync(bundled).equals(readFileSync(external)));
    for (const name of ["FFMPEG.md", "resources/FFmpeg-LGPL-2.1.txt"]) {
      const notice = path.join(portableRoot, name);
      check(name, notice, existsSync(notice) && statSync(notice).size > 1000);
    }
  }
  const icon = path.join(portableRoot, "resources", "icon.ico");
  check("01B icon", icon, existsSync(icon) && readFileSync(icon).equals(readFileSync("apps/desktop/build/icon.ico")));
  for (const name of ["LICENSE.electron.txt", "LICENSES.chromium.html"]) {
    const file = path.join(portableRoot, name);
    check(name, file, existsSync(file) && statSync(file).size > 100);
  }
  const file = path.join(portableRoot, "resources", "THIRD-PARTY-NOTICES.txt");
  const notices = existsSync(file) ? readFileSync(file, "utf8") : "";
  for (const name of ["NAudio/", "Microsoft.NETCore.App.Runtime.win-x64", "lucide-react", "better-sqlite3", "react-dom", "dotenv", "zod"]) {
    check(name + " notices", file, notices.includes(name));
  }
  check("license matches source", licensePath, existsSync(licensePath) && readFileSync(licensePath).equals(readFileSync("LICENSE")));
  check("resources directory", path.join(portableRoot, "resources"), existsSync(path.join(portableRoot, "resources")));
  check(
    "windows audio sidecar",
    path.join(portableRoot, "resources", "sidecars", "win-audio-capture", "win-audio-capture.exe"),
    existsSync(path.join(portableRoot, "resources", "sidecars", "win-audio-capture", "win-audio-capture.exe")),
  );
  check("README_PORTABLE.txt", path.join(portableRoot, "README_PORTABLE.txt"), existsSync(path.join(portableRoot, "README_PORTABLE.txt")));

  const forbidden = findForbidden(portableRoot);
  const realEnvIncluded = forbidden.realEnvFiles.length > 0;
  const runtimeDirsIncluded = forbidden.runtimeDirs.length > 0;
  checks.push({ label: "no real .env included", path: portableRoot, ok: !realEnvIncluded, matches: forbidden.realEnvFiles });
  checks.push({ label: "no storage/audio-temp/logs included", path: portableRoot, ok: !runtimeDirsIncluded, matches: forbidden.runtimeDirs });
  if (realEnvIncluded || runtimeDirsIncluded) failed = true;
}

for (const item of checks) {
  const status = item.ok ? "PASS" : "FAIL";
  const size = item.sizeBytes ? ` (${formatBytes(item.sizeBytes)})` : "";
  const matches = item.matches?.length ? ` matches=${JSON.stringify(item.matches, null, 2)}` : "";
  console.log(`${status} ${item.label}: ${item.path}${size}${matches}`);
}

if (failed || checks.some((item) => !item.ok)) {
  console.error("Portable zip smoke failed.");
  process.exit(1);
}

console.log("Portable zip smoke passed.");

function check(label, filePath, ok) {
  checks.push({ label, path: filePath, ok });
  if (!ok) failed = true;
}

function findForbidden(startDir) {
  const realEnvFiles = [];
  const runtimeDirs = [];
  const forbiddenDirs = new Set(["storage", "audio-temp", "logs"]);

  walk(startDir);
  return { realEnvFiles, runtimeDirs };

  function walk(current) {
    if (!existsSync(current)) return;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (forbiddenDirs.has(entry.name.toLowerCase())) {
          runtimeDirs.push(entryPath);
          continue;
        }
        walk(entryPath);
        continue;
      }
      if (entry.isFile() && entry.name === ".env") {
        realEnvFiles.push(entryPath);
      }
    }
  }
}

function assertInside(parent, candidate) {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Refusing to write outside ${parent}: ${candidate}`);
  }
}

function formatBytes(bytes) {
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

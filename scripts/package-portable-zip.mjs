import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { prepareFFmpeg, sourceName } from "./prepare-ffmpeg.mjs";

const root = process.cwd();
const distribution = process.argv.includes("--public");
const packageJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const version = packageJson.version ?? "0.1.0";
const releaseDir = path.join(root, "release");
const unpackedDir = path.join(releaseDir, "win-unpacked");
const unpackedExe = path.join(unpackedDir, "ESCopilot.exe");
const stagingRoot = path.join(releaseDir, "portable-zip-staging");
const portableRoot = path.join(stagingRoot, "ESCopilot-portable");
const zipPath = path.join(releaseDir, `ESCopilot-${version}-win-x64-portable.zip`);

if (!existsSync(unpackedExe)) {
  console.error("Run pnpm package:win:dir first.");
  process.exit(1);
}

assertInside(releaseDir, stagingRoot);
assertInside(releaseDir, zipPath);

rmSync(stagingRoot, { recursive: true, force: true });
rmSync(zipPath, { force: true });
mkdirSync(stagingRoot, { recursive: true });

console.log(`Copying ${unpackedDir}`);
console.log(`     to ${portableRoot}`);
cpSync(unpackedDir, portableRoot, { recursive: true });

scrubRuntimeSecretsAndState(portableRoot);
if (distribution) prepareFFmpeg(portableRoot, releaseDir);
writeFileSync(path.join(portableRoot, "README_PORTABLE.txt"), portableReadme(), "utf8");
writeFileSync(path.join(portableRoot, "ESCopilot Emergency Export.cmd"), portableEmergencyExportCmd(), "utf8");
copyOrCreateEnvExample(portableRoot);

const compress = spawnSync(
  "powershell.exe",
  [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    "Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
    "[IO.Compression.ZipFile]::CreateFromDirectory($env:ZIP_INPUT,$env:ZIP_OUTPUT,[IO.Compression.CompressionLevel]::Optimal,$true)",
  ],
  { cwd: root, encoding: "utf8", stdio: "pipe", env: { ...process.env, ZIP_INPUT: portableRoot, ZIP_OUTPUT: zipPath } },
);

if (compress.status !== 0) {
  if (compress.stdout) console.error(compress.stdout);
  if (compress.stderr) console.error(compress.stderr);
  console.error(`Failed to create portable zip: ${zipPath}`);
  process.exit(compress.status ?? 1);
}

const sizeBytes = statSync(zipPath).size;
console.log(`Portable zip created: ${zipPath}`);
console.log(`Portable zip size: ${formatBytes(sizeBytes)} (${sizeBytes} bytes)`);

function copyOrCreateEnvExample(targetRoot) {
  const envExample = path.join(root, ".env.example");
  if (existsSync(envExample)) {
    const template = readFileSync(envExample, "utf8");
    if (/^\s*[^#\s=]*(?:KEY|SECRET|PASSWORD|TOKEN)\s*=[^\r\n]*\S[^\r\n]*$/im.test(template)) {
      throw new Error("Refusing to package a populated credential template");
    }
    cpSync(envExample, path.join(targetRoot, ".env.example"));
    return;
  }

  writeFileSync(
    path.join(targetRoot, "ESCopilot.env.example"),
    [
      "HOME_LLAMA_BASE_URL=http://127.0.0.1:8080/v1",
      "HOME_LLAMA_API_KEY=your-key",
      "HOME_LLAMA_MODEL=qwen36-q4km",
      "GROQ_API_KEY=your-groq-key",
      "GROQ_ASR_MODEL=whisper-large-v3-turbo",
      "",
    ].join("\n"),
    "utf8",
  );
}

function scrubRuntimeSecretsAndState(targetRoot) {
  const forbiddenDirs = new Set(["storage", "logs", "audio-temp", "exports", "export", "backups"]);
  const entries = readdirSync(targetRoot, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(targetRoot, entry.name);
    if (entry.isDirectory()) {
      if (forbiddenDirs.has(entry.name.toLowerCase())) {
        rmSync(entryPath, { recursive: true, force: true });
        console.log(`Excluded runtime directory: ${entryPath}`);
        continue;
      }
      scrubRuntimeSecretsAndState(entryPath);
      continue;
    }
    if (entry.isFile() && /(?:^|\.)env(?:\.|$)|\.(?:db|sqlite3?)(?:-.*)?$|^(?:settings|auth)\.json$|\.(?:wav|mp3|m4a|log|pdb|pem|pfx|key)$/i.test(entry.name)) {
      rmSync(entryPath, { force: true });
      console.log(`Excluded local file: ${entryPath}`);
    }
  }
}

function portableReadme() {
  return `E&S Copilot Portable
Required Notice: E&S Copilot by Emily&Steve, Australia.
Noncommercial use only. See resources/EandS-LICENSE.txt.
Third-party software retains its own licenses. See resources/THIRD-PARTY-NOTICES.txt,
LICENSE.electron.txt and LICENSES.chromium.html. Includes FFmpeg under LGPL 2.1 or later.
${distribution ? `See FFMPEG.md and resources/${sourceName} for the corresponding source.
The LGPL library may be modified and replaced. Reverse engineering for debugging
such modifications is permitted. The app license does not restrict library rights.` : "Local test build only. Use package:win:public for redistribution."}

How to run:
1. Unzip this folder.
2. Double-click ESCopilot.exe.

Codex App Server / ChatGPT subscription:
- Install the official Codex app or CLI on the destination Windows machine.
- In ESCopilot Settings > Provider Setup > Codex App Server, use Sign in with ChatGPT.
- Use Test Reasoning Connection to verify the discovered model and connection.
- Default model: gpt-6.1-sol. Default reasoning effort: Medium.
- Change these in Codex App Server settings; QUICK mode and translation use low effort.
- No OpenAI API key is required. Codex subscription usage is shared and limited.
- No automatic paid API fallback. Near-exhausted or unverifiable quota pauses requests.
- Codex and ChatGPT credentials are not bundled in this zip.
- Sensitive meeting modes keep Home Qwen until cloud reasoning is explicitly confirmed.

Config:
- The zip does not include real API keys.
- Settings > Provider Setup includes Groq API key, its saved status, and Test Groq API.
- Enter the Groq key, click Save Settings, then Test Groq API. No audio is uploaded by this check.
- A blank password field can still have a saved key; look for Configured / Not configured.
- Saved keys stay on this Windows user under %APPDATA%\\ESCopilot\\config\\settings.json.
- Another Windows machine/user needs its own keys; they are intentionally not copied in the zip.
- To configure Home Qwen and Groq, create a .env file next to ESCopilot.exe, or use %APPDATA%\\ESCopilot\\.env.
- You can copy .env.example to .env and fill in:
  HOME_LLAMA_BASE_URL
  HOME_LLAMA_API_KEY
  HOME_LLAMA_MODEL
  GROQ_API_KEY
  GROQ_ASR_MODEL

Example:
HOME_LLAMA_BASE_URL=http://127.0.0.1:8080/v1
HOME_LLAMA_API_KEY=your-key
HOME_LLAMA_MODEL=qwen36-q4km
GROQ_API_KEY=your-groq-key
GROQ_ASR_MODEL=whisper-large-v3-turbo

Notes:
- The app does not bundle Qwen model files.
- The app connects to the existing llama.cpp server through Tailscale/LAN.
- Windows SmartScreen may warn because this local build is unsigned.
- If live audio capture fails, check that resources/sidecars/win-audio-capture/win-audio-capture.exe exists.

Exports:
- If the app opens, use the Summary or Settings export buttons.
- If the app does not open, run ESCopilot Emergency Export.cmd from this folder.
- Emergency export reads %APPDATA%\\ESCopilot\\storage\\escopilot.db and writes readable Markdown, HTML, TXT, and decoded CSV files to Desktop\\ESCopilot_EMERGENCY_EXPORT_<timestamp>\\.
- Keep the original ESCOPILOT_MEMORY_KEY if configured. Otherwise preserve escopilot.db.key beside the database and use the original Windows account on the original computer.
- Export readable data before changing machines. Do not share a used profile or used portable folder.
`;
}

function portableEmergencyExportCmd() {
  return [
    "@echo off",
    "setlocal",
    "cd /d \"%~dp0\"",
    "if not exist \"logs\" mkdir \"logs\"",
    "set \"LOG=%CD%\\logs\\emergency-export.log\"",
    "echo ESCopilot emergency export > \"%LOG%\"",
    "echo Started %DATE% %TIME% >> \"%LOG%\"",
    "echo.",
    "echo Running ESCopilot emergency export...",
    "echo Logs: %LOG%",
    "echo.",
    "\"%CD%\\ESCopilot.exe\" --emergency-export >> \"%LOG%\" 2>&1",
    "set \"EXITCODE=%ERRORLEVEL%\"",
    "echo. >> \"%LOG%\"",
    "echo Finished %DATE% %TIME% with exit code %EXITCODE% >> \"%LOG%\"",
    "echo.",
    "type \"%LOG%\"",
    "echo.",
    "if \"%EXITCODE%\"==\"0\" (",
    "  echo Emergency export finished. Check your Desktop for ESCopilot_EMERGENCY_EXPORT_*.",
    ") else (",
    "  echo Emergency export failed. Check logs\\emergency-export.log.",
    ")",
    "echo.",
    "pause",
    "exit /b %EXITCODE%",
    "",
  ].join("\r\n");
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

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const project = path.join(root, "sidecars", "win-audio-capture", "win-audio-capture.csproj");
const publishDir = path.join(root, "sidecars", "win-audio-capture", "bin", "Release", "net8.0-windows", "win-x64", "publish");
const fallbackDirs = [
  path.join(root, "sidecars", "win-audio-capture", "bin", "Release", "net8.0-windows"),
  path.join(root, "sidecars", "win-audio-capture", "bin", "Debug", "net8.0-windows"),
];

mkdirSync(publishDir, { recursive: true });

const dotnet = resolveDotnet();
if (!dotnet) {
  console.warn("dotnet SDK not found. Install .NET 8 SDK with: winget install Microsoft.DotNet.SDK.8");
  ensurePublishFallback("dotnet SDK was not found.");
  process.exit(0);
}

const version = spawnSync(dotnet, ["--version"], { encoding: "utf8" });
if (version.error) {
  console.warn(`dotnet SDK not available: ${version.error.message}`);
  ensurePublishFallback("dotnet SDK was not available.");
  process.exit(0);
}
console.log(`dotnet ${version.stdout.trim() || "version unknown"}`);

const result = spawnSync(dotnet, [
  "publish",
  project,
  "-c",
  "Release",
  "-r",
  "win-x64",
  "--self-contained",
  "true",
  "/p:PublishSingleFile=true",
  "/p:IncludeNativeLibrariesForSelfExtract=true",
], { cwd: root, encoding: "utf8", stdio: "pipe" });

if (result.status === 0 && existsSync(path.join(publishDir, "win-audio-capture.exe"))) {
  console.log(`Published Windows audio sidecar to ${publishDir}`);
  process.exit(0);
}

console.warn("dotnet publish for win-audio-capture failed; Electron packaging will continue with a fallback sidecar resource if available.");
if (result.stdout) console.warn(result.stdout);
if (result.stderr) console.warn(result.stderr);
ensurePublishFallback(`dotnet publish failed with exit code ${result.status ?? "unknown"}.`);
process.exit(0);

function resolveDotnet() {
  if (process.env.DOTNET_EXE && existsSync(process.env.DOTNET_EXE)) return process.env.DOTNET_EXE;
  const standard = "C:\\Program Files\\dotnet\\dotnet.exe";
  if (existsSync(standard)) return standard;
  return "dotnet";
}

function ensurePublishFallback(reason) {
  if (process.env.CI === "true") throw Error(reason);
  const fallback = fallbackDirs.find((candidate) => existsSync(path.join(candidate, "win-audio-capture.exe")));
  rmSync(publishDir, { recursive: true, force: true });
  mkdirSync(publishDir, { recursive: true });
  if (fallback) {
    cpSync(fallback, publishDir, { recursive: true });
    console.warn(`Copied existing sidecar build from ${fallback} to ${publishDir}`);
    return;
  }
  writeFileSync(path.join(publishDir, "README.txt"), `${reason}\nwin-audio-capture.exe is missing. Live audio capture will show a clear missing-sidecar error.\n`, "utf8");
}

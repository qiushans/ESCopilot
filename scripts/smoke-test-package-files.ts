import { existsSync, statSync } from "node:fs";
import path from "node:path";

interface FileCheck {
  label: string;
  path: string;
  exists: boolean;
  required: boolean;
  sizeBytes?: number;
}

function fileCheck(label: string, filePath: string, required: boolean): FileCheck {
  const exists = existsSync(filePath);
  return {
    label,
    path: filePath,
    exists,
    required,
    sizeBytes: exists ? statSync(filePath).size : undefined,
  };
}

const root = process.cwd();
const packageRoot = path.join(root, "release", "win-unpacked");
const appRoot = path.join(packageRoot, "resources", "app");

const exePath = path.join(packageRoot, "ESCopilot.exe");
const mainCandidates = [
  path.join(appRoot, "dist", "main", "index.js"),
  path.join(appRoot, "out", "main", "index.js"),
];
const preloadCandidates = [
  path.join(appRoot, "dist", "preload", "index.mjs"),
  path.join(appRoot, "out", "preload", "index.mjs"),
];
const rendererPath = path.join(appRoot, "dist", "renderer", "index.html");
const sidecarPath = path.join(packageRoot, "resources", "sidecars", "win-audio-capture", "win-audio-capture.exe");

const checks: FileCheck[] = [
  fileCheck("app executable", exePath, true),
  ...mainCandidates.map((candidate) => fileCheck(`main candidate${existsSync(candidate) ? " selected" : ""}`, candidate, false)),
  ...preloadCandidates.map((candidate) => fileCheck(`preload candidate${existsSync(candidate) ? " selected" : ""}`, candidate, false)),
  fileCheck("renderer index", rendererPath, true),
  fileCheck("windows audio sidecar", sidecarPath, true),
];

const selectedMain = mainCandidates.find((candidate) => existsSync(candidate));
const selectedPreload = preloadCandidates.find((candidate) => existsSync(candidate));
const selectedRenderer = existsSync(rendererPath) ? rendererPath : undefined;

console.log(JSON.stringify({
  packageRoot,
  selected: {
    main: selectedMain ?? null,
    preload: selectedPreload ?? null,
    renderer: selectedRenderer ?? null,
  },
  checks,
}, null, 2));

const missing: string[] = [];
if (!existsSync(exePath)) missing.push(exePath);
if (!selectedMain) missing.push(mainCandidates.join(" or "));
if (!selectedPreload) missing.push(preloadCandidates.join(" or "));
if (!selectedRenderer) missing.push(rendererPath);
if (!existsSync(sidecarPath)) missing.push(sidecarPath);

if (missing.length) {
  console.error("Packaged file smoke failed. Missing required file(s):");
  for (const item of missing) console.error(`- ${item}`);
  process.exit(1);
}

console.log("Packaged file smoke passed.");

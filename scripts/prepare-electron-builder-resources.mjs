import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const targetRoot = path.join(root, "apps", "desktop", "build-resources", "sidecars");
const target = path.join(targetRoot, "win-audio-capture");
const candidates = [
  path.join(root, "sidecars", "win-audio-capture", "bin", "Release", "net8.0-windows"),
  path.join(root, "sidecars", "win-audio-capture", "bin", "Debug", "net8.0-windows"),
];

rmSync(targetRoot, { recursive: true, force: true });
mkdirSync(targetRoot, { recursive: true });

const source = candidates.find((candidate) => existsSync(path.join(candidate, "win-audio-capture.exe")));
if (source) {
  cpSync(source, target, { recursive: true });
  console.log(`Prepared Windows audio sidecar resources from ${source}`);
} else {
  mkdirSync(target, { recursive: true });
  writeFileSync(path.join(target, "README.txt"), "win-audio-capture.exe was not built at packaging time. Live audio capture will show a clear missing-sidecar error.\n", "utf8");
  console.log("Windows audio sidecar executable not found; packaged placeholder README created.");
}

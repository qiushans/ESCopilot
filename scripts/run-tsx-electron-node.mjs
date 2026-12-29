import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
if (!args.length) {
  console.error("Usage: node scripts/run-tsx-electron-node.mjs <script.ts> [...args]");
  process.exit(1);
}

const root = process.cwd();
const electronBin = path.join(root, "apps", "desktop", "node_modules", ".bin", process.platform === "win32" ? "electron.cmd" : "electron");
const tsxRoot = realpathSync(path.join(root, "node_modules", "tsx"));
const tsxCli = path.join(tsxRoot, "dist", "cli.mjs");

if (!existsSync(electronBin)) {
  console.error(`Electron binary not found: ${electronBin}`);
  process.exit(1);
}
if (!existsSync(tsxCli)) {
  console.error(`tsx CLI not found: ${tsxCli}`);
  process.exit(1);
}

const nodePathParts = [
  path.join(tsxRoot, "dist", "node_modules"),
  path.join(tsxRoot, "node_modules"),
  path.dirname(tsxRoot),
  path.join(root, "node_modules", ".pnpm", "node_modules"),
];
if (process.env.NODE_PATH) nodePathParts.push(process.env.NODE_PATH);

const command = process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : electronBin;
const commandArgs = process.platform === "win32"
  ? ["/d", "/c", electronBin, tsxCli, ...args]
  : [tsxCli, ...args];

const child = spawn(command, commandArgs, {
  cwd: root,
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_PATH: nodePathParts.join(path.delimiter),
  },
  stdio: "inherit",
  windowsHide: true,
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});

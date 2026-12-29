import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function appDataDir(): string {
  return process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
}

function readLogSlice(logPath: string, offset: number): string {
  if (!existsSync(logPath)) return "";
  const content = readFileSync(logPath, "utf8");
  return content.length >= offset ? content.slice(offset) : content;
}

async function main(): Promise<void> {
  const root = process.cwd();
  const exePath = path.join(root, "release", "win-unpacked", "ESCopilot.exe");
  const logPath = path.join(appDataDir(), "ESCopilot", "logs", "main.log");

  if (!existsSync(exePath)) {
    console.error(`Packaged executable is missing: ${exePath}`);
    process.exit(1);
  }

  const logOffset = existsSync(logPath) ? statSync(logPath).size : 0;
  const child = spawn(exePath, [], {
    cwd: path.dirname(exePath),
    detached: false,
    stdio: "ignore",
    env: {
      ...process.env,
      ELECTRON_ENABLE_LOGGING: "1",
    },
  });

  console.log(JSON.stringify({
    launched: true,
    exePath,
    pid: child.pid ?? null,
    logPath,
  }, null, 2));

  await sleep(5000);

  const processStillRunning = child.pid !== undefined && child.exitCode === null && !child.killed;
  const newLog = readLogSlice(logPath, logOffset);
  const markerFound = /"event":"(did-finish-load|dom-ready)"/.test(newLog);
  const fallbackLoaded = /"event":"renderer-fallback"/.test(newLog);

  if (child.pid && processStillRunning) {
    spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  }

  const result = {
    processStillRunning,
    markerFound,
    fallbackLoaded,
    logPath,
    logTail: newLog.trim().split(/\r?\n/).slice(-12),
  };
  console.log(JSON.stringify(result, null, 2));

  if (!processStillRunning) {
    console.error("Packaged launch smoke failed: ESCopilot.exe was not running after 5 seconds.");
    process.exit(1);
  }

  if (!markerFound) {
    console.error("Packaged launch smoke failed: main.log did not contain did-finish-load or dom-ready.");
    process.exit(1);
  }

  if (fallbackLoaded) {
    console.error("Packaged launch smoke failed: fallback renderer page was loaded.");
    process.exit(1);
  }

  console.log("Packaged launch smoke passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { existsSync, mkdirSync, writeFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { createASRRouterFromEnv } from "@escopilot/asr-router";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";

dotenv.config({ path: path.join(process.cwd(), ".env") });

const settings = settingsFromEnv();
const checks: Array<{ name: string; ok: boolean; message: string }> = [];

void main();

async function main(): Promise<void> {
  checks.push({ name: "Home Qwen config", ok: Boolean(settings.homeLlamaBaseUrl && settings.homeLlamaModel), message: `${settings.homeLlamaBaseUrl} model=${settings.homeLlamaModel}` });
  checks.push(await healthCheck("Home Qwen health", async () => (await new ModelRouter(settings).health()).find((item) => item.providerId === "home-qwen-llamacpp")));
  checks.push({ name: "Groq key exists", ok: Boolean(settings.groqApiKey), message: settings.groqApiKey ? "configured" : "GROQ_API_KEY missing; Groq ASR unavailable" });
  checks.push(await healthCheck("ASR provider health", async () => (await createASRRouterFromEnv(settings).health()).find((item) => item.providerId === "groq-whisper-large-v3-turbo")));
  checks.push({ name: "storage writable", ...checkWritable(resolvePath(settings.storageDir)) });
  checks.push({ name: "audio temp writable", ...checkWritable(resolvePath(settings.audioTempDir)) });
  checks.push({ name: "sidecar executable", ok: sidecarExists(), message: sidecarExists() ? "win-audio-capture executable found" : "win-audio-capture executable not found; build sidecar before live capture" });
  checks.push({ name: "secrets", ok: true, message: "no secret values printed" });

  const ready = checks.every((check) => check.ok);
  console.log(JSON.stringify({
    status: ready ? "Ready" : "Needs attention",
    generatedAt: new Date().toISOString(),
    checks,
  }, null, 2));
}

function resolvePath(configuredPath: string): string {
  return path.isAbsolute(configuredPath) ? configuredPath : path.resolve(process.cwd(), configuredPath);
}

function checkWritable(dir: string): { ok: boolean; message: string } {
  try {
    mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.escopilot-readiness-${Date.now()}.tmp`);
    writeFileSync(probe, "ok", "utf8");
    unlinkSync(probe);
    return { ok: true, message: dir };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

async function healthCheck(name: string, fn: () => Promise<{ ok: boolean; message?: string; latencyMs?: number } | undefined>) {
  try {
    const result = await fn();
    return { name, ok: result?.ok === true, message: result ? `${result.message ?? ""}${result.latencyMs ? ` (${result.latencyMs} ms)` : ""}` : "not found" };
  } catch (err) {
    return { name, ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

function sidecarExists(): boolean {
  return [
    path.join(process.cwd(), "sidecars", "win-audio-capture", "bin", "Release", "net8.0-windows", "win-audio-capture.exe"),
    path.join(process.cwd(), "sidecars", "win-audio-capture", "bin", "Debug", "net8.0-windows", "win-audio-capture.exe"),
  ].some(existsSync);
}

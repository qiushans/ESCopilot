import { resolve } from "node:path";
import dotenv from "dotenv";
import { settingsFromEnv } from "@escopilot/model-router";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

async function main(): Promise<void> {
  const settings = settingsFromEnv();
  if (!settings.localAsrEnabled) {
    console.log("Local ASR is disabled. Set ESCOPILOT_LOCAL_ASR_ENABLED=true and run sidecars/local-asr before this smoke.");
    process.exit(2);
  }

  try {
    const started = Date.now();
    const res = await fetch(`${settings.localAsrBaseUrl.replace(/\/$/, "")}/health`, {
      headers: settings.localAsrApiKey ? { Authorization: `Bearer ${settings.localAsrApiKey}` } : undefined,
      signal: AbortSignal.timeout(Math.min(settings.localAsrTimeoutMs, 8000)),
    });
    const body = await res.text();
    if (!res.ok) {
      console.log(`Local ASR health failed: HTTP ${res.status}. Start sidecars/local-asr or configure LOCAL_ASR_BASE_URL.`);
      console.log(body.slice(0, 500));
      process.exit(2);
    }
    console.log(JSON.stringify({ ok: true, provider: "local-qwen3-asr", baseUrl: settings.localAsrBaseUrl, latencyMs: Date.now() - started, body: body.slice(0, 500) }, null, 2));
  } catch (err) {
    console.log(`Local ASR unavailable. Start sidecars/local-asr or configure LOCAL_ASR_BASE_URL. ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

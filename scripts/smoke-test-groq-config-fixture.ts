import assert from "node:assert/strict";
import { applySettingsOverridesToEnv, mergeSettingsOverrides, publicSettingsOverrides, resolveRuntimePaths, settingsDiagnostics } from "@escopilot/shared";
import { settingsFromEnv } from "@escopilot/model-router";
import { checkGroqConnection } from "../apps/desktop/src/main/providerSetup";

async function main() {
  const key = "fixture-groq-key-not-a-real-secret";
  const saved = mergeSettingsOverrides({ groqAsr: { apiKey: key, defaultModel: "whisper-large-v3-turbo" } }, { groqAsr: { timeoutMs: 30000 } });
  const env: Record<string, string | undefined> = { GROQ_API_KEY: "" };
  applySettingsOverridesToEnv(saved, env);
  assert.equal(env.GROQ_API_KEY, key);
  assert.equal(settingsDiagnostics(settingsFromEnv(env)).groqAsr.apiKeyExists, true);
  assert.ok(!JSON.stringify(publicSettingsOverrides(saved)).includes(key));
  assert.equal(saved.groqAsr?.apiKey, key);
  const paths = resolveRuntimePaths({ repoRoot: "Z:/ExampleProject", userDataDir: "C:/fixture/ESCopilot", packaged: true, env: {} });
  assert.ok(paths.settingsPath.replaceAll("\\", "/").endsWith("/ESCopilot/config/settings.json"));

  let requests = 0;
  const fetcher = (async (url, init) => {
    requests++;
    assert.equal(url, "https://api.groq.com/openai/v1/models");
    assert.equal((init?.headers as Record<string, string>).Authorization, `Bearer ${key}`);
    assert.equal(init?.redirect, "error");
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  assert.equal((await checkGroqConnection(undefined, fetcher)).configured, false);
  assert.equal(requests, 0);
  assert.equal((await checkGroqConnection(key, fetcher)).ok, true);
  const rejected = await checkGroqConnection(key, (async () => new Response(key, { status: 401 })) as typeof fetch);
  assert.equal(rejected.ok, false); assert.equal(rejected.statusCode, 401);
  assert.ok(!JSON.stringify(rejected).includes(key));
  const failed = await checkGroqConnection(key, (async () => { throw new Error(`Authorization: Bearer ${key}`); }) as typeof fetch);
  assert.ok(!JSON.stringify(failed).includes(key));
  console.log("PASS portable Groq settings survive blank env/save, safe snapshots, fixed HTTPS endpoint, missing/valid/rejected key and network errors");
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

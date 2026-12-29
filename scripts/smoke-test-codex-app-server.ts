import assert from "node:assert/strict";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { CodexAppServerProvider, ModelRouter, reasoningSettingsFromEnv, settingsFromEnv } from "@escopilot/model-router";
import type { TaskRequest } from "@escopilot/shared";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? ".env") });

async function main() {
  const settings = reasoningSettingsFromEnv();
  const provider = new CodexAppServerProvider(settings);
  try {
    const status = await provider.initialize();
    console.log(JSON.stringify({ connection: status.connection, authMode: status.authMode, plan: status.planType,
      model: status.selectedModel, models: status.models.map(m => m.id), quota: status.quota }, null, 2));
    if (process.argv.includes("--check")) return;
    if (process.argv.includes("--medium")) {
      assert.equal(settings.preferredModel, "gpt-6.1-sol");
      assert.equal(settings.effort, "medium");
      const checked = await provider.healthCheck();
      assert.equal(checked.connection, "online", checked.lastError);
      assert.equal(checked.actualModel, "gpt-6.1-sol");
      assert.equal(checked.effort, "medium");
      console.log(JSON.stringify({ result: "PASS", model: checked.actualModel, effort: checked.effort, latencyMs: checked.latencyMs }));
      return;
    }
    const router = new ModelRouter(settingsFromEnv(), provider);
    const request: TaskRequest = {
      sessionId: "codex-fixed-fixture", mode: "general", provider: "codex-app-server", taskType: "segment_translation",
      allowCloudFallback: false, allowThinking: false,
      recentTranscript: [{ id: "fixture-1", sessionId: "codex-fixed-fixture", speaker: "remote", source: "manual", language: "en",
        text: "Please send the written quote before approval. We will review the delivery date tomorrow.", createdAt: new Date().toISOString() }],
    };
    const translation = await router.run(request);
    assert.equal(translation.providerId, "codex-app-server");
    assert.equal(translation.resultSource, "provider", translation.providerError);
    assert.equal(translation.translations?.[0]?.segment_id, "fixture-1");
    assert.ok(translation.translations?.[0]?.zh.trim());
    console.log("PASS segment_translation: fixed text translated through Codex App Server");
    if (process.argv.includes("--full")) {
      for (const taskType of ["realtime_summary", "reply_options", "meeting_summary"] as const) {
        const result = await router.run({ ...request, taskType, allowThinking: taskType === "meeting_summary" });
        assert.equal(result.providerId, "codex-app-server");
        assert.equal(result.resultSource, "provider", result.providerError);
        if (taskType === "reply_options") assert.equal(result.reply_options.length, 6);
        else assert.ok(result.summary_zh?.trim() || result.session_summary_zh?.trim());
        console.log(`PASS ${taskType}: provider result validated`);
      }
    }
    console.log(JSON.stringify({ model: provider.getStatus().actualModel, latencyMs: provider.getStatus().latencyMs }));
  } catch (error) {
    console.error(provider.getStatus().lastError ?? (error instanceof Error ? error.message : "Codex smoke failed."));
    process.exitCode = 1;
  } finally { await provider.dispose(); }
}
void main();

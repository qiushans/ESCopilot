import assert from "node:assert/strict";
import { defaultReasoningSettings, redactReasoningError } from "@escopilot/shared";
import { assertCodexIncludedQuota, codexChildEnvironment, CodexAppServerProvider, codexThreadParams, selectCodexModel,
  effortForReasoningAction, migrateReasoningSettings, reasoningSettingsFromEnv,
  type CodexRpc, type RpcNotification, type CodexQuota } from "@escopilot/model-router";

class FixtureRpc implements CodexRpc {
  executable = "fixture-codex.exe";
  calls: Array<{ method: string; params: any }> = [];
  notifications = new Set<(event: RpcNotification) => void>();
  closeListeners = new Set<() => void>();
  timers = new Set<ReturnType<typeof setTimeout>>();
  accountType: string | null = "chatgpt";
  quota: CodexQuota = { ordinaryUsageAllowed: true, rateLimits: { primary: { usedPercent: 20 } } };
  active = 0;
  maxActive = 0;
  starts = 0;
  stalls = 0;
  failTurn = false;
  earlyCompletion = false;
  closed = 0;
  efforts = ["low", "medium"];
  tiers: string[] = [];
  expectedTier = "default";
  async start() { return { userAgent: "fixture-codex/1.0" }; }
  async request<T = any>(method: string, params?: any): Promise<T> {
    this.calls.push({ method, params });
    let value: any;
    switch (method) {
      case "account/read": value = { account: this.accountType ? { type: this.accountType, planType: "pro" } : null }; break;
      case "model/list": value = { data: [{ model: "gpt-6.1-sol", isDefault: true, supportedReasoningEfforts: this.efforts.map(reasoningEffort => ({ reasoningEffort })), serviceTiers: this.tiers.map(id => ({id})) }], nextCursor: null }; break;
      case "account/rateLimits/read": value = this.quota; break;
      case "thread/start":
        assert.deepEqual(params, codexThreadParams("gpt-6.1-sol"));
        value = { thread: { id: `thread-${this.starts}` }, model: "gpt-6.1-sol", modelProvider: "openai" }; break;
      case "turn/start": {
        this.starts++; this.active++; this.maxActive = Math.max(this.maxActive, this.active);
        assert.equal(params.serviceTierForTurn, this.expectedTier);
        assert.deepEqual(params.environments, []);
        const turnId = `turn-${this.starts}`;
        this.emit("turn/started", { threadId: params.threadId, turn: { id: turnId } });
        const finish = () => {
          this.active--;
          this.emit("item/completed", { threadId: params.threadId, item: { type: "reasoning", id: "private", text: "DO NOT FORWARD" } });
          this.emit("item/completed", { threadId: params.threadId, item: { type: "agentMessage", phase: "commentary", id: "comment", text: "DO NOT FORWARD" } });
          this.emit("item/completed", { threadId: params.threadId, item: { type: "agentMessage", phase: "final_answer", id: turnId, text: "OK" } });
          this.emit("turn/completed", { threadId: params.threadId, turn: { id: turnId, status: this.failTurn ? "failed" : "completed", items: [], error: { message: "PRIVATE_FIXTURE_PAYLOAD" } } });
        };
        if (this.stalls > 0) this.stalls--;
        else if (this.earlyCompletion) finish();
        else { const timer = setTimeout(() => { this.timers.delete(timer); finish(); }, 12); this.timers.add(timer); }
        value = { turn: { id: turnId } }; break;
      }
      case "turn/interrupt": value = {}; break; // Acknowledgment deliberately does not complete the turn.
      case "thread/unsubscribe": value = {}; break;
      default: throw new Error(`Unexpected RPC method ${method}`);
    }
    return value;
  }
  emit(method: string, params: any) { for (const listener of this.notifications) listener({ method, params }); }
  onNotification(listener: (event: RpcNotification) => void) { this.notifications.add(listener); return () => { this.notifications.delete(listener); }; }
  onClose(listener: () => void) { this.closeListeners.add(listener); return () => { this.closeListeners.delete(listener); }; }
  async close() { this.closed++; for (const timer of this.timers) clearTimeout(timer); this.timers.clear(); this.active = 0; for (const listener of this.closeListeners) listener(); }
}

const messages = [{ role: "user" as const, content: "Fixed fixture, not a meeting record." }];
const settings = structuredClone(defaultReasoningSettings);
async function fixture(name: string, run: (provider: CodexAppServerProvider, rpc: FixtureRpc) => Promise<void>) {
  const rpc = new FixtureRpc();
  const provider = new CodexAppServerProvider(settings, () => {}, rpc);
  try { await run(provider, rpc); console.log(`PASS ${name}`); }
  finally { await provider.dispose(); }
}

async function main() {
  assert.equal(settings.preferredModel, "gpt-6.1-sol");
  assert.equal(settings.effort, "medium");
  assert.equal(reasoningSettingsFromEnv({ ESCOPILOT_CODEX_MODEL: "auto-astra" }).preferredModel, "gpt-6.1-sol");
  assert.equal(reasoningSettingsFromEnv({ ESCOPILOT_CODEX_REASONING_EFFORT: "low" }).effort, "low");
  const legacy = { ...settings, preferredModel: "auto-astra" }; delete (legacy as Partial<typeof settings>).effort;
  assert.equal(migrateReasoningSettings(legacy).preferredModel, "gpt-6.1-sol");
  assert.equal(migrateReasoningSettings(legacy).effort, "medium");
  assert.equal(migrateReasoningSettings({ ...settings, preferredModel: "gpt-6-astra" }).preferredModel, "gpt-6-astra");
  assert.equal(effortForReasoningAction(settings, "next"), "medium");
  assert.equal(effortForReasoningAction(settings, "periodic"), "medium");
  assert.equal(effortForReasoningAction({ ...settings, mode: "quick" }, "next"), "low");
  assert.equal(effortForReasoningAction({ ...settings, mode: "quick" }, "deep"), "medium");
  console.log("PASS Sol 6.1 medium defaults, legacy migration, explicit custom models and quick-mode override");
  assert.deepEqual(codexChildEnvironment({ PATH: "fixture", OPENAI_API_KEY: "secret", GROQ_API_KEY: "secret", ESCOPILOT_MEMORY_KEY: "secret", ELECTRON_RUN_AS_NODE: "1" }), { PATH: "fixture" });
  const thread = codexThreadParams("gpt-6-astra");
  assert.equal(thread.ephemeral, true); assert.deepEqual(thread.environments, []);
  assert.equal(thread.approvalPolicy, "never"); assert.equal(thread.sandbox, "read-only");
  assert.deepEqual(thread.selectedCapabilityRoots, []);
  assert.throws(() => selectCodexModel([{ id: "unrelated", ownedBy: "codex" }], settings), /No configured model/);
  assert.equal(selectCodexModel([{ id: "gpt-5.6-sol", ownedBy: "codex" }], settings).model, "gpt-5.6-sol");
  assert.throws(() => assertCodexIncludedQuota({}, "gpt-6-astra"), /Cannot verify/);
  assert.throws(() => assertCodexIncludedQuota({ ordinaryUsageAllowed: false }, "gpt-6-astra"), /unavailable/);
  assert.throws(() => assertCodexIncludedQuota({ rateLimits: { primary: { usedPercent: 95 } } }, "gpt-6-astra"), /nearly exhausted/);
  assert.ok(!redactReasoningError("key=SECRET", ["SECRET"]).includes("SECRET"));
  console.log("PASS environment isolation, ephemeral text-only configuration, discovered-model selection, quota guards");
  await fixture("configured medium effort is sent to the Sol 6.1 server", async (provider, rpc) => {
    const result = await provider.complete(messages, settings.effort);
    assert.equal(result.model, "gpt-6.1-sol"); assert.equal(result.effort, "medium");
    assert.equal(rpc.calls.find(call => call.method === "turn/start")?.params.effort, "medium");
  });
  {
    const rpc = new FixtureRpc();
    rpc.efforts.push("ultra"); rpc.tiers = ["priority"]; rpc.expectedTier = "priority";
    const provider = new CodexAppServerProvider({ ...settings, effort: "ultra", serviceTier: "priority" }, () => {}, rpc);
    try {
      const result = await provider.complete(messages, "ultra");
      assert.equal(result.effort, "ultra");
      assert.equal(rpc.calls.find(call => call.method === "turn/start")?.params.serviceTierForTurn, "priority");
      console.log("PASS ultra effort and priority service tier");
    } finally { await provider.dispose(); }
  }
  await fixture("unsupported medium effort fails before inference instead of silently lowering effort", async (provider, rpc) => {
    rpc.efforts = ["low"];
    await assert.rejects(provider.complete(messages, "medium"), /does not support medium/);
    assert.equal(rpc.starts, 0);
  });
  await fixture("ChatGPT authentication required; API-key mode sends no inference", async (provider, rpc) => {
    rpc.accountType = "apiKey";
    await assert.rejects(provider.complete(messages, "low"), /Sign in with ChatGPT/);
    assert.equal(rpc.starts, 0);
  });
  await fixture("quota exhausted sends no inference or fallback", async (provider, rpc) => {
    rpc.quota.ordinaryUsageAllowed = false;
    await assert.rejects(provider.complete(messages, "low"), /included usage/);
    assert.equal(rpc.starts, 0); assert.equal(provider.getStatus().connection, "rate_limited");
  });
  await fixture("single concurrency and final-answer-only event parsing", async (provider, rpc) => {
    const one = provider.complete(messages, "low");
    const two = provider.complete(messages, "medium");
    const three = provider.complete(messages, "low");
    assert.deepEqual((await Promise.all([one, two, three])).map(r => r.text), ["OK", "OK", "OK"]);
    assert.equal(rpc.maxActive, 1); assert.equal(provider.getStatus().queuedRequests, 0);
  });
  {
    const translationRpc = new FixtureRpc();
    const reasoningRpc = new FixtureRpc();
    translationRpc.stalls = 1;
    const translation = new CodexAppServerProvider(settings, () => {}, translationRpc);
    const reasoning = new CodexAppServerProvider(settings, () => {}, reasoningRpc);
    try {
      const stalled = translation.complete(messages, "low", { timeoutMs: 300 });
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.equal(translationRpc.active, 1);
      const result = await reasoning.complete(messages, "medium");
      assert.equal(result.text, "OK");
      assert.equal(translationRpc.active, 1);
      await assert.rejects(stalled, /timeout/i);
      console.log("PASS reasoning does not wait for stalled translation");
    } finally { await translation.dispose(); await reasoning.dispose(); }
  }
  await fixture("completion event before turn/start response", async (provider, rpc) => {
    rpc.earlyCompletion = true;
    assert.equal((await provider.complete(messages, "low")).text, "OK");
  });
  await fixture("timeout closes unfinished turn before queue continues", async (provider, rpc) => {
    rpc.stalls = 1;
    const first = provider.complete(messages, "low", { timeoutMs: 30 });
    const next = provider.complete(messages, "low");
    await assert.rejects(first, /timeout/);
    assert.equal((await next).text, "OK");
    assert.ok(rpc.closed >= 1); assert.equal(rpc.maxActive, 1); assert.equal(provider.getStatus().queuedRequests, 0);
  });
  await fixture("provider errors never leak response payload", async (provider, rpc) => {
    rpc.failTurn = true;
    await assert.rejects(provider.complete(messages, "low"), /Previous result kept/);
    assert.ok(!JSON.stringify(provider.getStatus()).includes("PRIVATE_FIXTURE_PAYLOAD"));
  });
  await fixture("aborted queued requests are not sent", async (provider, rpc) => {
    const controller = new AbortController(); controller.abort();
    await assert.rejects(provider.complete(messages, "low", { signal: controller.signal }), /cancelled/);
    assert.equal(rpc.starts, 0); assert.equal(provider.getStatus().queuedRequests, 0);
  });
}
void main().catch(error => { console.error(error); process.exitCode = 1; });

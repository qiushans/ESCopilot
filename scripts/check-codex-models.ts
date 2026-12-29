import { StdioCodexRpc } from "../packages/model-router/src/reasoning/codexRpc";

async function main() {
  const rpc = new StdioCodexRpc();
  try {
    await rpc.start();
    const account = await rpc.request<{ account?: { type?: string; planType?: string } }>("account/read", { refreshToken: false });
    console.log("Authentication:", account.account?.type ?? "none", "Plan:", account.account?.planType ?? "unknown");
    const response = await rpc.request<{ data: Array<{ model: string; isDefault?: boolean; supportedReasoningEfforts?: Array<{ reasoningEffort: string }>; serviceTiers?: unknown }> }>("model/list", { cursor: null, limit: 100, includeHidden: false });
    for (const model of response.data) console.log(model.model, model.isDefault ? "(default)" : "", (model.supportedReasoningEfforts ?? []).map(x => x.reasoningEffort).join(","), JSON.stringify(model.serviceTiers ?? []));
  } finally { await rpc.close(); }
}
main().catch(() => { console.error("Could not retrieve the signed-in Codex model list."); process.exitCode = 1; });

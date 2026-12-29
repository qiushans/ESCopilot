import {
  copilotResultSchema, defaultReasoningSettings,
  type ReasoningSettings, type ReasoningModel, type ReasoningProviderStatus,
  type ReasoningRequest, type ReasoningResult, type ReasoningEffort,
} from "@escopilot/shared";
import { extractJson } from "../json";
import { reasoningMessages } from "./prompt";

export type ReasoningMessage = { role: "system" | "user" | "assistant"; content: string };
export interface ReasoningProvider {
  initialize(): Promise<ReasoningProviderStatus>;
  healthCheck(): Promise<ReasoningProviderStatus>;
  listModels(): Promise<ReasoningModel[]>;
  analyze(request: ReasoningRequest, signal?: AbortSignal): Promise<ReasoningResult>;
  cancel(): void;
  getStatus(): ReasoningProviderStatus;
}

export { reasoningSettingsFromEnv } from "./settings";

export function assertLocalGateway(baseUrl: string): string {
  const url = new URL(baseUrl);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("OmniRoute must use a localhost URL without embedded credentials.");
  }
  return url.toString().replace(/\/$/, "");
}

export function isCodexModel(model: ReasoningModel): boolean {
  return /^(cx|codex)\//i.test(model.id) || /^codex(?:-oauth)?$/i.test(model.ownedBy);
}
export function selectReasoningModel(models: ReasoningModel[], settings: Pick<ReasoningSettings, "preferredModel" | "fallbackModels">): { model: string; fallbackReason?: string } {
  const eligible = models.filter(isCodexModel);
  const match = (preference: string) => {
    if (preference === "auto-astra") return eligible.find(m => /gpt[-_.]?6[-_.]?astra/i.test(m.id));
    if (preference === "auto-gpt-5.6-sol") return eligible.find(m => /gpt[-_.]?5[._-]?6[-_.]?sol/i.test(m.id));
    return eligible.find(m => m.id === preference);
  };
  const preferred = match(settings.preferredModel);
  if (preferred) return { model: preferred.id };
  for (const fallback of settings.fallbackModels) {
    const candidate = match(fallback);
    if (candidate) return { model: candidate.id, fallbackReason: `Preferred model ${settings.preferredModel} is unavailable; using discovered ${candidate.id}.` };
  }
  throw new Error("No configured Codex subscription model was discovered. Enable Codex OAuth in OmniRoute and check model access for this gateway key.");
}

export class OmniRouteError extends Error {
  constructor(message: string, readonly statusCode?: number, readonly retryAfterMs = 0) { super(message); }
}

export class OmniRouteReasoningProvider implements ReasoningProvider {
  private status: ReasoningProviderStatus;
  private initializedAt = 0;
  private initializing?: Promise<ReasoningProviderStatus>;
  private active = new Set<AbortController>();
  constructor(private settings: ReasoningSettings, private apiKey = process.env.OMNIROUTE_API_KEY, private fetcher: typeof fetch = fetch) {
    this.status = { connection: "idle", baseUrl: assertLocalGateway(settings.baseUrl), models: [], quota: {} };
  }
  getStatus(): ReasoningProviderStatus { return structuredClone(this.status); }
  cancel(): void { for (const controller of this.active) controller.abort(); }
  async listModels(): Promise<ReasoningModel[]> {
    const res = await this.fetcher(`${this.status.baseUrl}/models`, { headers: this.headers(), signal: AbortSignal.timeout(8000), redirect: "error" });
    this.readMetadata(res);
    if (!res.ok) throw this.httpError(res);
    const body = await res.json() as { data?: Array<{ id?: unknown; owned_by?: unknown }> };
    this.status.models = (body.data ?? []).filter(m => typeof m.id === "string").map(m => ({ id: String(m.id), ownedBy: typeof m.owned_by === "string" ? m.owned_by : "" }));
    return this.status.models;
  }
  async initialize(): Promise<ReasoningProviderStatus> {
    if (this.initializing) return this.initializing;
    this.initializing = (async () => {
      this.status.connection = "checking";
      try {
        const choice = selectReasoningModel(await this.listModels(), this.settings);
        this.status.selectedModel = choice.model;
        this.status.fallbackReason = choice.fallbackReason;
        this.status.connection = "online";
        this.status.lastError = undefined;
        this.initializedAt = Date.now();
      } catch (err) {
        this.setFailure(err);
        throw err;
      } finally { this.status.lastCheckedAt = new Date().toISOString(); }
      return this.getStatus();
    })();
    try { return await this.initializing; } finally { this.initializing = undefined; }
  }
  async healthCheck(): Promise<ReasoningProviderStatus> {
    try {
      await this.initialize();
      const result = await this.complete([{ role: "user", content: "Reply only OK." }], "low", { maxOutputTokens: 256 });
      if (result.text.trim().replace(/[.!]/g, "") !== "OK") throw new Error("Reasoning connection test did not return OK.");
    } catch (err) { this.setFailure(err); }
    return this.getStatus();
  }
  async analyze(request: ReasoningRequest, signal?: AbortSignal): Promise<ReasoningResult> {
    const result = await this.complete(reasoningMessages(request), request.effort, { signal, maxOutputTokens: request.effort === "medium" ? 2200 : 1500 });
    let parsed: unknown;
    try { parsed = JSON.parse(extractJson(result.text)); } catch { throw new Error("AI update had a formatting issue; previous result kept."); }
    const validated = copilotResultSchema.safeParse(parsed);
    if (!validated.success) throw new Error("AI update was incomplete; previous result kept.");
    return { output: validated.data, model: result.model, latencyMs: result.latencyMs, effort: request.effort, fallbackReason: this.status.fallbackReason, createdAt: new Date().toISOString() };
  }
  async complete(messages: ReasoningMessage[], effort: ReasoningEffort, options: { signal?: AbortSignal; maxOutputTokens?: number } = {}): Promise<{ text: string; model: string; latencyMs: number }> {
    if (!this.status.selectedModel || Date.now() - this.initializedAt > 300000) await this.initialize();
    const controller = new AbortController();
    this.active.add(controller);
    const timeout = setTimeout(() => controller.abort(new Error("Reasoning request timed out.")), effort === "medium" ? this.settings.deepTimeoutMs : this.settings.quickTimeoutMs);
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    const started = Date.now();
    try {
      const res = await this.fetcher(`${this.status.baseUrl}/responses`, {
        method: "POST", headers: this.headers(), redirect: "error", signal: controller.signal,
        body: JSON.stringify({ model: this.status.selectedModel, reasoning: { effort }, input: messages, max_output_tokens: options.maxOutputTokens ?? 1600, store: false, stream: false }),
      });
      this.readMetadata(res);
      if (!res.ok) {
        if (res.status === 404) { this.initializedAt = 0; this.status.selectedModel = undefined; }
        throw this.httpError(res);
      }
      const body = await res.text();
      const response = decodeResponsesBody(body, res.headers.get("content-type") ?? "");
      if (response.status === "incomplete" || response.status === "failed" || !response.text.trim()) throw new Error("Reasoning returned an incomplete response; previous result kept.");
      this.status.actualModel = response.model || this.status.selectedModel;
      this.status.latencyMs = Date.now() - started;
      this.status.effort = effort;
      this.status.connection = "online";
      this.status.lastError = undefined;
      this.status.retryAfterMs = 0;
      if (response.model && response.model !== this.status.selectedModel && !this.status.selectedModel?.endsWith(`/${response.model}`)) {
        this.status.fallbackReason = `Gateway returned ${response.model} for requested ${this.status.selectedModel}. Check gateway model routing.`;
      }
      return { text: response.text, model: this.status.actualModel!, latencyMs: this.status.latencyMs };
    } catch (err) {
      const error = controller.signal.aborted && !options.signal?.aborted ? new Error("Reasoning request timed out; previous result kept.") : err;
      if (!options.signal?.aborted) this.setFailure(error);
      throw error;
    } finally {
      clearTimeout(timeout); this.active.delete(controller); options.signal?.removeEventListener("abort", abort);
    }
  }
  private headers(): Record<string, string> { return { "Content-Type": "application/json", ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}) }; }
  private readMetadata(res: Response): void {
    const version = res.headers.get("x-omniroute-version");
    if (version && /^[\w.+-]{1,80}$/.test(version)) this.status.version = version;
    for (const name of ["x-ratelimit-remaining-requests", "x-ratelimit-remaining-tokens", "x-ratelimit-reset-requests", "retry-after"]) {
      const value = res.headers.get(name);
      if (value && /^[\w., :+-]{1,80}$/.test(value)) this.status.quota[name] = value;
    }
  }
  private httpError(res: Response): OmniRouteError {
    const retry = res.headers.get("retry-after") ?? "";
    const retryAfterMs = Math.min(300000, Math.max(0, /^\d+(\.\d+)?$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now() || 0));
    const message = res.status === 401 || res.status === 403 ? "Codex authentication or gateway access required. Check OmniRoute setup."
      : res.status === 429 ? "Subscription quota or rate limit reached. Automatic analysis will slow down."
      : `Reasoning temporarily unavailable (HTTP ${res.status}).`;
    return new OmniRouteError(message, res.status, retryAfterMs);
  }
  private setFailure(err: unknown): void {
    const message = err instanceof OmniRouteError || (err instanceof Error && /^(No configured|Reasoning |AI |Codex |Subscription)/.test(err.message)) ? (err as Error).message : "Reasoning temporarily unavailable. Check the local OmniRoute service.";
    this.status.lastError = message;
    this.status.connection = err instanceof OmniRouteError && [401, 403].includes(err.statusCode ?? 0) ? "auth_required"
      : err instanceof OmniRouteError && err.statusCode === 429 ? "rate_limited" : message.startsWith("No configured") ? "no_model" : "offline";
    this.status.retryAfterMs = err instanceof OmniRouteError ? err.retryAfterMs : 0;
  }
}

// Only message output is surfaced; reasoning items and reasoning deltas are ignored.
export function decodeResponsesBody(body: string, contentType = ""): { text: string; model?: string; status?: string } {
  const decode = (value: any) => ({
    text: typeof value.output_text === "string" ? value.output_text : (Array.isArray(value.output) ? value.output : [])
      .filter((item: any) => item.type === "message" && item.role === "assistant")
      .flatMap((item: any) => Array.isArray(item.content) ? item.content : [])
      .filter((part: any) => part.type === "output_text" && typeof part.text === "string").map((part: any) => part.text).join(""),
    model: typeof value.model === "string" ? value.model : undefined, status: value.status as string | undefined,
  });
  if (!contentType.includes("text/event-stream")) {
    try { return decode(JSON.parse(body)); } catch { throw new Error("Reasoning returned invalid Responses JSON."); }
  }
  for (const line of body.split(/\r?\n/).reverse()) {
    if (!line.startsWith("data:") || line.includes("[DONE]")) continue;
    let event; try { event = JSON.parse(line.slice(5).trim()); } catch { continue; }
    if (event.type === "response.completed") return decode(event.response);
  }
  throw new Error("Reasoning stream ended before completion; previous result kept.");
}

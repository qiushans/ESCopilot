import { buildJsonRepairMessages, buildMessages, buildReplySupplementMessages } from "@escopilot/prompts";
import { cloudFallbackForbidden, modeToSensitivity, type AppSettings, type LLMProviderId, type ModelTaskResponse, type ProviderHealth, type ReplyOption, type TaskRequest, type TaskType } from "@escopilot/shared";
import { buildProviderConfigs, isLiveTask, type ProviderConfig } from "./config";
import { fallbackResponse } from "./fallback";
import { extractFallbackKeyTermsFromTranscript } from "./keyTerms";
import { parseModelTaskResponseDetailed } from "./json";
import { callOpenAICompatible, type ChatCallOptions } from "./openaiCompatible";
import { reasoningSettingsFromEnv } from "./reasoning/settings";
import { CodexAppServerProvider } from "./reasoning/codex";

export interface ModelRouterDiagnostics {
  lastModelError: string;
  lastRawParserError: string;
  lastModelTaskType: TaskType | "";
  lastProviderId: LLMProviderId | "";
  resultSource: NonNullable<ModelTaskResponse["resultSource"]> | "";
  updatedAt: string;
}

class ModelOutputError extends Error {
  constructor(message: string, readonly rawParserError: string) {
    super(message);
    this.name = "ModelOutputError";
  }
}

export class ModelRouter {
  private providers: ProviderConfig[];
  private codex: CodexAppServerProvider;
  private ownsCodex: boolean;
  private diagnostics: ModelRouterDiagnostics = {
    lastModelError: "",
    lastRawParserError: "",
    lastModelTaskType: "",
    lastProviderId: "",
    resultSource: "",
    updatedAt: "",
  };
  constructor(private settings: AppSettings, codex?: CodexAppServerProvider) {
    this.providers = buildProviderConfigs(settings); this.ownsCodex = !codex;
    this.codex = codex ?? new CodexAppServerProvider(settings.reasoning ?? reasoningSettingsFromEnv());
  }
  refresh(settings: AppSettings, codex?: CodexAppServerProvider): void {
    this.settings = settings; this.providers = buildProviderConfigs(settings);
    if (this.ownsCodex) void this.codex.dispose();
    this.ownsCodex = !codex;
    this.codex = codex ?? new CodexAppServerProvider(settings.reasoning ?? reasoningSettingsFromEnv());
  }
  async dispose(): Promise<void> { if (this.ownsCodex) await this.codex.dispose(); }
  listProviders(): ProviderConfig[] { return this.providers.map((p) => ({ ...p, apiKey: p.apiKey ? "***" : "" })); }
  getDiagnostics(): ModelRouterDiagnostics { return { ...this.diagnostics }; }

  async health(): Promise<ProviderHealth[]> {
    const results: ProviderHealth[] = [];
    for (const p of this.providers) {
      if (p.id === "codex-app-server") {
        const status = await this.codex.healthCheck();
        results.push({ providerId: p.id, ok: status.connection === "online", latencyMs: status.latencyMs, message: status.lastError ?? status.selectedModel });
        continue;
      }
      if (p.id === "mock-llm") { results.push({ providerId: p.id, ok: true, message: "enabled by ESCOPILOT_ENABLE_MOCK=true" }); continue; }
      const started = Date.now();
      try {
        if (!p.baseUrl) throw new Error("baseUrl missing");
        const res = await fetch(`${p.baseUrl.replace(/\/$/, "")}/models`, {
          headers: p.apiKey ? { Authorization: `Bearer ${p.apiKey}` } : undefined,
          signal: AbortSignal.timeout(Math.min(p.timeoutMs, 8000)),
        });
        results.push({ providerId: p.id, ok: res.ok, latencyMs: Date.now() - started, message: res.ok ? "ok" : `HTTP ${res.status}` });
      } catch (err) {
        results.push({ providerId: p.id, ok: false, latencyMs: Date.now() - started, message: err instanceof Error ? err.message : String(err) });
      }
    }
    if (!this.settings.mockEnabled) results.push({ providerId: "mock-llm", ok: false, message: "disabled; set ESCOPILOT_ENABLE_MOCK=true to enable" });
    return results;
  }

  async run(request: TaskRequest): Promise<ModelTaskResponse> {
    const order = this.providerOrder(request);
    let lastError = order.length ? "provider failed" : `provider ${request.provider ?? "home-qwen-llamacpp"} is not configured or enabled`;
    for (const provider of order) {
      try {
        if (provider.id === "mock-llm") return withSource(mockResponse(request), provider.id, "mock");
        const parsed = await this.runProvider(provider, request);
        const resultSource = parsed.partial ? "provider_partial" : "provider";
        this.recordModelDiagnostics({
          request,
          providerId: provider.id,
          resultSource,
          lastModelError: parsed.partial ? "Model output was partially recovered." : "",
          lastRawParserError: parsed.parserError ?? "",
        });
        return withSource(this.enrichKeyTerms(parsed.response, request), provider.id, resultSource, parsed.partial ? "Model output was partially recovered." : undefined);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        this.recordModelDiagnostics({
          request,
          providerId: provider.id,
          resultSource: "fallback",
          lastModelError: lastError,
          lastRawParserError: err instanceof ModelOutputError ? err.rawParserError : lastError,
        });
      }
    }
    return withSource(fallbackResponse(request.mode, lastError), order[0]?.id ?? request.provider ?? "home-qwen-llamacpp", "fallback", lastError);
  }

  private async runProvider(provider: ProviderConfig, request: TaskRequest): Promise<ReturnType<typeof parseModelTaskResponseDetailed>> {
    const isTranslationTask = request.taskType === "segment_translation";
    const isLive = isLiveTask(request.taskType);
    const requestProvider = isTranslationTask
      ? { ...provider, timeoutMs: Math.min(provider.timeoutMs, 15000) }
      : isLive
        ? { ...provider, timeoutMs: Math.max(provider.timeoutMs, 30000) }
        : provider;
    const text = await this.callProvider({
      provider: requestProvider,
      messages: buildMessages(request),
      temperature: isTranslationTask ? 0.1 : isLive ? 0.2 : 0.35,
      maxTokens: isTranslationTask ? 700 : isLive ? 1100 : 1800,
      thinking: !isTranslationTask && !isLive && request.allowThinking === true,
    }, isTranslationTask);
    try {
      const parsed = parseModelTaskResponseDetailed(text);
      return this.ensureSixReplyOptions(requestProvider, request, parsed);
    } catch (parseError) {
      const repaired = await this.callProvider({
        provider: requestProvider,
        messages: buildJsonRepairMessages(text),
        temperature: 0,
        maxTokens: isTranslationTask ? 600 : 1200,
        thinking: false,
      }, isTranslationTask);
      try {
        const parsed = await this.ensureSixReplyOptions(requestProvider, request, parseModelTaskResponseDetailed(repaired));
        const originalMessage = parseError instanceof Error ? parseError.message : String(parseError);
        return {
          ...parsed,
          parserError: parsed.parserError ? `Original parse failed: ${originalMessage}; repair parser issue: ${parsed.parserError}` : `Original parse failed: ${originalMessage}`,
        };
      } catch (repairError) {
        const originalMessage = parseError instanceof Error ? parseError.message : String(parseError);
        const repairMessage = repairError instanceof Error ? repairError.message : String(repairError);
        throw new ModelOutputError(friendlyModelError(request.taskType), `Invalid model JSON; original parse failed: ${originalMessage}; repair parse failed: ${repairMessage}`);
      }
    }
  }

  private async ensureSixReplyOptions(
    requestProvider: ProviderConfig,
    request: TaskRequest,
    parsed: Awaited<ReturnType<typeof parseModelTaskResponseDetailed>>,
  ): Promise<Awaited<ReturnType<typeof parseModelTaskResponseDetailed>>> {
    if (request.taskType !== "reply_options" && request.taskType !== "realtime_summary") return parsed;
    const current = uniqueReplyOptions(parsed.response.reply_options);
    if (current.length >= 6) {
      return { ...parsed, response: { ...parsed.response, reply_options: current.slice(0, 6) } };
    }

    let parserError = parsed.parserError;
    let supplemented = current;
    try {
      const supplementText = await this.callProvider({
        provider: requestProvider,
        messages: buildReplySupplementMessages(request, current.map((reply) => reply.english)),
        temperature: 0.2,
        maxTokens: 900,
        thinking: false,
      });
      const supplement = parseModelTaskResponseDetailed(supplementText);
      supplemented = uniqueReplyOptions([...current, ...supplement.response.reply_options]).slice(0, 6);
      if (supplement.parserError) parserError = [parserError, `Reply supplement parser issue: ${supplement.parserError}`].filter(Boolean).join("; ");
    } catch (err) {
      parserError = [parserError, `Reply supplement failed: ${err instanceof Error ? err.message : String(err)}`].filter(Boolean).join("; ");
    }

    const completed = uniqueReplyOptions([...supplemented, ...safeSupplementalReplyOptions(request.mode)]).slice(0, 6);
    const partial = parsed.partial || completed.length < 6 || Boolean(parserError);
    if (completed.length < 6) throw new ModelOutputError(friendlyModelError(request.taskType), parserError || "Provider returned fewer than six reply options and supplement did not complete them.");
    return {
      ...parsed,
      partial,
      parserError,
      response: {
        ...parsed.response,
        reply_options: completed,
      },
    };
  }

  private providerOrder(request: TaskRequest): ProviderConfig[] {
    const requested = request.provider ?? "home-qwen-llamacpp";
    if (requested === "codex-app-server" || requested === "omniroute") return [this.findProvider("codex-app-server")!];
    const home = this.findProvider("home-qwen-llamacpp");
    const online = this.findProvider("online-api");
    const mock = this.findProvider("mock-llm");
    const canCloud = !cloudFallbackForbidden(request.mode) && (request.allowCloudFallback ?? this.settings.cloudFallbackAllowed);
    if (request.taskType === "writing_suggestions" && requested === "online-api") return !cloudFallbackForbidden(request.mode) && online ? [online] : [];
    if (requested === "online-api") return canCloud && online ? [online, home].filter(Boolean) as ProviderConfig[] : [home].filter(Boolean) as ProviderConfig[];
    if (requested === "auto") return canCloud && online ? [home, online].filter(Boolean) as ProviderConfig[] : [home].filter(Boolean) as ProviderConfig[];
    if (requested === "mock-llm") return [mock].filter(Boolean) as ProviderConfig[];
    return [home].filter(Boolean) as ProviderConfig[];
  }
  private findProvider(id: LLMProviderId): ProviderConfig | undefined { return this.providers.find((p) => p.id === id); }
  private async callProvider(options: ChatCallOptions, translation = false): Promise<string> {
    if (options.provider.id !== "codex-app-server") return callOpenAICompatible(options);
    const effort = translation ? "low" : options.thinking ? "medium" : this.settings.reasoning?.effort ?? "medium";
    return (await this.codex.complete(options.messages, effort, {
      maxOutputTokens: options.maxTokens,
      timeoutMs: !translation && effort === "medium" ? this.settings.reasoning?.deepTimeoutMs ?? 90000 : options.provider.timeoutMs,
    })).text;
  }

  private enrichKeyTerms(response: ModelTaskResponse, request: TaskRequest): ModelTaskResponse {
    if (response.key_terms?.length) return { ...response, key_terms: response.key_terms.slice(0, 5) };
    const fallback = extractFallbackKeyTermsFromTranscript(request.recentTranscript, 5);
    return fallback.length ? { ...response, key_terms: fallback } : response;
  }

  private recordModelDiagnostics(input: {
    request: TaskRequest;
    providerId: LLMProviderId;
    resultSource: NonNullable<ModelTaskResponse["resultSource"]>;
    lastModelError?: string;
    lastRawParserError?: string;
  }): void {
    this.diagnostics = {
      lastModelError: input.lastModelError ?? "",
      lastRawParserError: input.lastRawParserError ?? "",
      lastModelTaskType: input.request.taskType,
      lastProviderId: input.providerId,
      resultSource: input.resultSource,
      updatedAt: new Date().toISOString(),
    };
  }
}

function uniqueReplyOptions(options: ReplyOption[]): ReplyOption[] {
  const seen = new Set<string>();
  const unique: ReplyOption[] = [];
  for (const option of options) {
    const english = option.english.trim();
    if (!english) continue;
    const key = english.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ ...option, english });
  }
  return unique;
}

function safeSupplementalReplyOptions(mode: TaskRequest["mode"]): ReplyOption[] {
  const modeSpecific = mode === "doctor"
    ? "Could you explain the risks, side effects, and follow-up steps in writing?"
    : mode === "lawyer"
      ? "Could you please confirm the legal deadline and next step in writing?"
      : mode === "accountant"
        ? "Could you confirm the tax or cash-flow impact in writing?"
        : "Could you confirm the cost, timeline, and risk before I decide?";
  return [
    { label_zh: "澄清", english: "Could you clarify the key point before I respond?", tone: "clarify" },
    { label_zh: "保守", english: "I need to review that before I agree.", tone: "conservative" },
    { label_zh: "坚定", english: "I cannot approve that verbally today.", tone: "firm" },
    { label_zh: "下一步", english: "Could you tell me the next step and timing?", tone: "progress" },
    { label_zh: "书面确认", english: "Could you please put that in writing?", tone: "conservative" },
    { label_zh: "细节", english: modeSpecific, tone: "clarify" },
  ];
}

function withSource(response: ModelTaskResponse, providerId: LLMProviderId, resultSource: NonNullable<ModelTaskResponse["resultSource"]>, providerError?: string): ModelTaskResponse {
  return { ...response, providerId, resultSource, providerError };
}

export function friendlyModelError(taskType: TaskType): string {
  if (taskType === "reply_options") return "AI reply generation had a formatting issue. Keeping previous replies.";
  if (taskType === "segment_translation") return "Translation is pending.";
  if (taskType === "realtime_summary") return "Current meaning update failed. Retrying on next transcript.";
  if (taskType === "background_explanation") return "Risk/context update failed; previous result kept.";
  if (taskType === "meeting_summary") return "Summary generation had a formatting issue. Please regenerate.";
  return "Model output had a formatting issue.";
}

function mockResponse(request: TaskRequest): ModelTaskResponse {
  const latest = request.recentTranscript.at(-1)?.text ?? "";
  const sensitivity = modeToSensitivity(request.mode);
  return {
    summary_zh: latest ? `模拟输出：对方刚才主要在说「${latest}」。` : "模拟输出：暂无 transcript。",
    key_terms: latest.toLowerCase().includes("variation") ? [{ term: "variation", explanation_zh: "工程/合同变更，可能涉及额外费用、工期变化或需要书面批准。", suggested_question_en: "Could you send the variation in writing?" }] : [],
    risk_level: sensitivity === "normal" ? "medium" : "high",
    risk_notes_zh: "这是 mock 模型输出。真实使用时请连接 home-qwen-llamacpp。",
    reply_options: [
      { label_zh: "请重复", english: "Could you please repeat that more slowly?", tone: "clarify" },
      { label_zh: "请简单解释", english: "Could you explain that in simpler terms?", tone: "clarify" },
      { label_zh: "要求书面确认", english: "Could you please send that to me in writing?", tone: "conservative" },
      { label_zh: "暂不口头同意", english: "I’d like to review it in writing before I agree.", tone: "firm" },
    ],
  };
}

import {
  defaultReasoningSettings, cloudFallbackForbidden, type CopilotSnapshot, type ReasoningAction,
  type ReasoningSettings, type ReasoningResult, type ReasoningEventName, type SessionRecord, type TranscriptSegment, type LLMProviderId,
} from "@escopilot/shared";
import { MemoryStore } from "@escopilot/memory";
import { MeetingContextManager, CodexAppServerProvider, ReasoningScheduler, migrateReasoningSettings, reasoningSettingsFromEnv } from "@escopilot/model-router";

export class CopilotService {
  private provider: CodexAppServerProvider;
  private settings: ReasoningSettings;
  private sessionId?: string;
  private scheduler?: ReasoningScheduler;
  private status: CopilotSnapshot["status"] = "idle";
  private result?: ReasoningResult;
  private error?: string;
  private timer: NodeJS.Timeout;
  private preflight = { asr: false, audio: false, reasoning: false };
  hotkeyErrors: string[] = [];
  constructor(private memory: MemoryStore, settings: Partial<ReasoningSettings>, private hooks: {
    changed: (snapshot: CopilotSnapshot) => void;
    result: (sessionId: string, result: ReasoningResult, transcript: TranscriptSegment[]) => void;
    event: (name: ReasoningEventName, details: Record<string, unknown>) => void;
  }) {
    this.settings = validateReasoningSettings({ ...reasoningSettingsFromEnv(), ...settings });
    this.provider = new CodexAppServerProvider(this.settings, () => this.emit());
    this.timer = setInterval(() => this.scheduler?.tick(), 500);
  }
  getSettings(): ReasoningSettings { return structuredClone(this.settings); }
  setAsrConfigured(configured: boolean): void { this.preflight.asr = configured; this.emit(); }
  getProvider(): CodexAppServerProvider { return this.provider; }
  async login(): Promise<string | undefined> { return this.provider.login(); }
  getSnapshot(): CopilotSnapshot {
    return {
      sessionId: this.sessionId, settings: this.getSettings(), provider: this.provider.getStatus(),
      status: this.status, sessionStatus: this.session()?.status ?? "active", result: this.result,
      context: this.scheduler ? structuredClone(this.scheduler.context.state) : undefined,
      error: this.error, preflight: { ...this.preflight }, hotkeyErrors: [...this.hotkeyErrors],
    };
  }
  effectiveProvider(session: SessionRecord): LLMProviderId {
    if (cloudFallbackForbidden(session.mode) && !session.reasoningCloudConfirmedAt) return "home-qwen-llamacpp";
    return session.llmProvider === "omniroute" ? "codex-app-server" : session.llmProvider;
  }
  activate(sessionId: string): void {
    if (this.sessionId === sessionId && this.scheduler) return;
    this.scheduler?.setPaused(true);
    this.sessionId = sessionId;
    this.result = undefined;
    const session = this.session();
    if (!session) throw new Error("Session not found.");
    const context = new MeetingContextManager(sessionId, this.memory.getReasoningState(sessionId));
    context.state.goal = session.meetingGoalZh ?? context.state.goal;
    context.state.notes = session.importantContext ?? context.state.notes;
    context.state.rollingSummary ||= session.rollingSummaryZh ?? "";
    context.ingest(this.memory.getRecentTranscript(sessionId, 200));
    if (context.state.lastResult) this.result = { output: context.state.lastResult, model: "Previous session result", effort: "low", createdAt: new Date(context.state.lastCompressedAt).toISOString(), latencyMs: 0 };
    const scheduler = new ReasoningScheduler(context, this.provider, this.settings, () => this.memory.getSession(sessionId)?.mode ?? "general", {
      state: (status, error) => { if (this.scheduler !== scheduler) return; this.status = status; this.error = error; this.emit(); },
      result: result => {
        if (this.scheduler !== scheduler) return;
        this.result = result;
        this.memory.saveReasoningState(context.state);
        this.memory.updateRollingSummary(sessionId, result.output.summary_zh);
        this.hooks.result(sessionId, result, context.snapshot(this.session()?.mode ?? session.mode).recentTranscript);
      },
      event: (name, details) => this.hooks.event(name, details),
    });
    this.scheduler = scheduler;
    scheduler.setPaused(session.status !== "active" || this.effectiveProvider(session) !== "codex-app-server");
    this.memory.saveReasoningState(context.state);
    this.emit();
  }
  ingest(sessionId: string, segments: TranscriptSegment[], automatic = true): void {
    if (this.sessionId !== sessionId) return;
    const session = this.session();
    if (!session || !this.scheduler) return;
    this.scheduler.context.state.goal = session.meetingGoalZh ?? "";
    this.scheduler.context.state.notes = session.importantContext ?? "";
    if (automatic && session.status === "active" && this.effectiveProvider(session) === "codex-app-server") this.scheduler.ingest(segments);
    else this.scheduler.context.ingest(segments);
    this.memory.saveReasoningState(this.scheduler.context.state);
  }
  async preflightCheck(checks: { asr: boolean; audio: () => Promise<boolean> }): Promise<CopilotSnapshot> {
    this.preflight.asr = checks.asr;
    const [audio, reasoning] = await Promise.allSettled([checks.audio(), this.provider.initialize()]);
    this.preflight.audio = audio.status === "fulfilled" && audio.value;
    this.preflight.reasoning = reasoning.status === "fulfilled" && reasoning.value.connection === "online";
    this.emit();
    return this.getSnapshot();
  }
  async testConnection(): Promise<CopilotSnapshot> {
    this.preflight.reasoning = (await this.provider.healthCheck()).connection === "online";
    this.emit(); return this.getSnapshot();
  }
  submit(action: Exclude<ReasoningAction, "periodic">, query?: string): CopilotSnapshot {
    const session = this.session();
    if (!session || !this.scheduler) throw new Error("Create or select a session first.");
    if (this.effectiveProvider(session) !== "codex-app-server") throw new Error("Select Codex App Server for this session before using subscription reasoning.");
    if (session.status === "ended") throw new Error("This session has ended. Create a new session first.");
    this.scheduler.submit(action, query?.slice(0, 1000));
    return this.getSnapshot();
  }
  updateSession(input: { title?: string; meetingGoalZh?: string; importantContext?: string; status?: "active" | "paused" | "ended"; provider?: LLMProviderId; confirmCloud?: boolean }): SessionRecord {
    const session = this.session();
    if (!session) throw new Error("Create a session first.");
    if (input.provider && !["codex-app-server", "home-qwen-llamacpp", "online-api", "auto", "mock-llm"].includes(input.provider)) throw new Error("Unknown model provider.");
    if (input.provider === "mock-llm" && process.env.ESCOPILOT_ENABLE_MOCK !== "true") throw new Error("Mock is disabled.");
    if (input.provider === "codex-app-server" && cloudFallbackForbidden(session.mode) && !session.reasoningCloudConfirmedAt && !input.confirmCloud) throw new Error("Confirm sending this sensitive session's text to OpenAI through Codex first.");
    const updated = this.memory.updateSessionDetails(session.id, {
      ...(input.title !== undefined ? { title: input.title.slice(0, 160) } : {}),
      ...(input.meetingGoalZh !== undefined ? { meetingGoalZh: input.meetingGoalZh.slice(0, 2000) } : {}),
      ...(input.importantContext !== undefined ? { importantContext: input.importantContext.slice(0, 4000) } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.provider ? { llmProvider: input.provider } : {}),
      ...(input.confirmCloud ? { reasoningCloudConfirmedAt: new Date().toISOString() } : {}),
    });
    if (this.scheduler) {
      this.scheduler.context.state.goal = updated.meetingGoalZh ?? "";
      this.scheduler.context.state.notes = updated.importantContext ?? "";
      this.memory.saveReasoningState(this.scheduler.context.state);
      this.scheduler.setPaused(updated.status !== "active" || this.effectiveProvider(updated) !== "codex-app-server");
    }
    this.emit(); return updated;
  }
  async finish(sessionId: string): Promise<void> {
    if (sessionId === this.sessionId) await this.scheduler?.settle();
    this.memory.updateSessionDetails(sessionId, { status: "ended" });
    this.emit();
  }
  async configure(settings: Partial<ReasoningSettings>): Promise<ReasoningSettings> {
    const next = validateReasoningSettings({ ...this.settings, ...settings, hotkeys: { ...this.settings.hotkeys, ...settings.hotkeys } });
    this.scheduler?.setPaused(true);
    await this.provider.dispose();
    this.settings = next;
    this.provider = new CodexAppServerProvider(next, () => this.emit());
    const id = this.sessionId;
    this.sessionId = undefined;
    if (id) this.activate(id);
    this.emit(); return this.getSettings();
  }
  emit(): void { this.hooks.changed(this.getSnapshot()); }
  async dispose(): Promise<void> { clearInterval(this.timer); this.scheduler?.setPaused(true); await this.provider.dispose(); }
  private session(): SessionRecord | undefined { return this.sessionId ? this.memory.getSession(this.sessionId) : undefined; }
}

export function validateReasoningSettings(value: ReasoningSettings): ReasoningSettings {
  value = migrateReasoningSettings(value);
  if (!["low", "medium", "ultra"].includes(value.effort) || !["default", "priority"].includes(value.serviceTier ?? "default") || !["auto", "quick", "deep"].includes(value.mode) || !["minimal", "normal", "active"].includes(value.intensity) || !["codex-app-server", "home-qwen-llamacpp"].includes(value.provider)) throw new Error("Invalid reasoning settings.");
  const hotkeys = { ...defaultReasoningSettings.hotkeys, ...value.hotkeys };
  const enabled = Object.values(hotkeys).filter(Boolean);
  if (new Set(enabled.map(k => k.toLowerCase())).size !== enabled.length || enabled.some(k => k.length > 80)) throw new Error("Hotkeys must be unique valid Electron accelerators, or empty to disable.");
  return { ...value, preferredModel: value.preferredModel.trim().slice(0, 120) || defaultReasoningSettings.preferredModel, fallbackModels: value.fallbackModels.filter(v => typeof v === "string").slice(0, 6), hotkeys,
    cooldownMs: Math.max(8000, Math.min(120000, value.cooldownMs || 10000)),
    quickTimeoutMs: Math.max(5000, Math.min(90000, value.quickTimeoutMs || 30000)),
    deepTimeoutMs: Math.max(10000, Math.min(180000, value.deepTimeoutMs || 90000)),
  };
}

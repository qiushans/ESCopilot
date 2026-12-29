import type { ESCopilotMode, ReasoningAction, ReasoningEffort, ReasoningEventName, ReasoningResult, ReasoningSettings, TranscriptSegment } from "@escopilot/shared";
import { highValueTrigger, MeetingContextManager } from "./context";
import { OmniRouteError, type ReasoningProvider } from "./omniroute";

type Job = { action: ReasoningAction; query?: string; priority: number; effort: ReasoningEffort };
export function effortForReasoningAction(settings: ReasoningSettings, action: ReasoningAction): ReasoningEffort {
  if (settings.effort === "ultra" && settings.mode !== "quick") return "ultra";
  if (action === "deep" || action === "summary" || settings.mode === "deep") return "medium";
  return settings.mode === "quick" ? "low" : settings.effort;
}
export class ReasoningScheduler {
  private revision = 0;
  private completed = 0;
  private lastStart = -Infinity;
  private lastAutoDeep = -Infinity;
  private triggerRevision = 0;
  private consumedTrigger = 0;
  private failedCount = 0;
  private nextAutomaticAt = 0;
  private pending?: Job;
  private active?: { job: Job; controller: AbortController; done: Promise<void> };
  private paused = false;
  constructor(
    readonly context: MeetingContextManager,
    private provider: ReasoningProvider,
    private settings: ReasoningSettings,
    private mode: () => ESCopilotMode,
    private hooks: {
      result: (result: ReasoningResult) => void;
      state: (status: "idle" | "running" | "pending" | "paused" | "offline", error?: string) => void;
      event: (name: ReasoningEventName, details: Record<string, unknown>) => void;
    },
    private clock = Date.now,
  ) {}
  configure(settings: ReasoningSettings): void { this.settings = settings; }
  ingest(segments: TranscriptSegment[]): void {
    const added = this.context.ingest(segments);
    if (!added.length) return;
    this.revision++;
    if (added.some(s => highValueTrigger(s.text))) this.triggerRevision = this.revision;
    if (this.active) this.hooks.state("pending");
  }
  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) { this.pending = undefined; this.active?.controller.abort(); }
    this.hooks.state(paused ? "paused" : "idle");
  }
  submit(action: Exclude<ReasoningAction, "periodic">, query?: string): void {
    const effort = effortForReasoningAction(this.settings, action);
    const job: Job = { action, query, effort, priority: action === "deep" || action === "summary" ? 3 : 2 };
    if (!this.pending || job.priority >= this.pending.priority) this.pending = job;
    if (this.active && job.priority > this.active.job.priority) this.active.controller.abort();
    this.tick();
  }
  tick(): void {
    if (this.active) return;
    if (this.pending) { const job = this.pending; this.pending = undefined; this.start(job); return; }
    const now = this.clock();
    const remainingRequests = Number(this.provider.getStatus().quota["x-ratelimit-remaining-requests"]);
    const lowQuota = Number.isFinite(remainingRequests) && remainingRequests < 10;
    const cooldown = lowQuota ? Math.max(30000, this.settings.cooldownMs * 3) : this.settings.intensity === "active" ? 8000 : this.settings.cooldownMs;
    if (this.paused || this.settings.intensity === "minimal" || this.revision <= this.completed || now < this.nextAutomaticAt || now - this.lastStart < cooldown) return;
    const escalate = this.settings.mode === "auto" && this.triggerRevision > this.consumedTrigger && now - this.lastAutoDeep >= 120000;
    if (escalate) { this.lastAutoDeep = now; this.consumedTrigger = this.triggerRevision; }
    this.start({ action: "periodic", priority: 1, effort: escalate ? "medium" : effortForReasoningAction(this.settings, "periodic") });
  }
  async settle(): Promise<void> { this.setPaused(true); await this.active?.done; }
  private start(job: Job): void {
    const revision = this.revision;
    const controller = new AbortController();
    const context = this.context.snapshot(this.mode(), job.effort === "medium");
    if (!context.recentTranscript.length && !context.rollingSummary) {
      this.hooks.state("idle", "Add transcript before requesting advice."); return;
    }
    this.lastStart = this.clock();
    this.hooks.state("running");
    this.hooks.event("reasoning.started", { action: job.action, effort: job.effort, segmentCount: context.recentTranscript.length, contextChars: JSON.stringify(context).length });
    const done = (async () => {
      try {
        const result = await this.provider.analyze({ context, action: job.action, effort: job.effort, query: job.query }, controller.signal);
        if (controller.signal.aborted) return;
        this.context.apply(result.output, this.clock());
        this.completed = revision;
        this.failedCount = 0;
        this.nextAutomaticAt = 0;
        this.hooks.result(result);
        this.hooks.event("reasoning.completed", { model: result.model, effort: result.effort, latencyMs: result.latencyMs });
        this.hooks.state(this.revision > revision ? "pending" : "idle");
      } catch (err) {
        if (controller.signal.aborted) { this.hooks.event("reasoning.cancelled", { action: job.action }); return; }
        this.failedCount++;
        const retryMs = this.provider.getStatus().retryAfterMs ?? (err instanceof OmniRouteError ? err.retryAfterMs : 0);
        this.nextAutomaticAt = this.clock() + Math.max(retryMs, Math.min(120000, 2000 * 2 ** Math.min(this.failedCount, 6)));
        const message = this.provider.getStatus().lastError || "AI update failed; previous result kept.";
        this.hooks.state("offline", message);
        this.hooks.event("reasoning.failed", { message, retryInMs: this.nextAutomaticAt - this.clock() });
      } finally {
        this.active = undefined;
        if (this.paused) this.hooks.state("paused");
        if (this.pending) this.tick();
      }
    })();
    this.active = { job, controller, done };
  }
}

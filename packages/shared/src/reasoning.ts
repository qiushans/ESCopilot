import { z } from "zod/v3";
import type { ESCopilotMode, TranscriptSegment } from "./types";
import { modelTaskResponseSchema } from "./schemas";

export type ReasoningMode = "auto" | "quick" | "deep";
export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "ultra";
export type ReasoningAction = "periodic" | "next" | "deep" | "unanswered" | "summary" | "manual";
export type ReasoningEventName = "reasoning.started" | "reasoning.completed" | "reasoning.cancelled" | "reasoning.failed";
export type CoachingIntensity = "minimal" | "normal" | "active";
export interface ReasoningSettings {
  provider: "codex-app-server" | "omniroute" | "home-qwen-llamacpp";
  codexExecutable?: string;
  baseUrl: string;
  preferredModel: string;
  fallbackModels: string[];
  effort: "low" | "medium" | "ultra";
  serviceTier?: "default" | "priority";
  mode: ReasoningMode;
  intensity: CoachingIntensity;
  quickTimeoutMs: number;
  deepTimeoutMs: number;
  cooldownMs: number;
  hotkeys: { next: string; deep: string; unanswered: string; summary: string; overlay: string };
}
export const defaultReasoningSettings: ReasoningSettings = {
  provider: "codex-app-server", baseUrl: "stdio://", codexExecutable: "",
  preferredModel: "gpt-6.1-sol", fallbackModels: ["auto-gpt-5.6-sol"], effort: "medium",
  mode: "auto", intensity: "normal", quickTimeoutMs: 30000, deepTimeoutMs: 90000, cooldownMs: 10000,
  hotkeys: { next: "F8", deep: "F9", unanswered: "F10", summary: "F11", overlay: "CommandOrControl+Shift+Space" },
};
const lines = z.array(z.string().trim().min(1).max(500)).max(12).default([]);
export const copilotResultSchema = z.object({
  status: z.enum(["normal", "caution", "important"]),
  next_reply: z.string().trim().min(1).max(600),
  why: z.string().trim().max(600),
  summary_zh: z.string().trim().min(1).max(1800),
  ask_next: lines, unanswered: lines, risks: lines, facts_to_verify: lines,
  commitments_detected: lines, amounts_dates: lines,
  confirmed_facts: lines, disputed_facts: lines, decisions: lines, next_actions: lines,
  answered_questions: lines,
  reply_options: modelTaskResponseSchema.shape.reply_options.optional(),
  key_terms: modelTaskResponseSchema.shape.key_terms.optional(),
});
export type CopilotResult = z.infer<typeof copilotResultSchema>;
export interface ReasoningModel { id: string; ownedBy: string; efforts?: string[]; serviceTiers?: string[]; isDefault?: boolean }
export interface ReasoningProviderStatus {
  connection: "idle" | "checking" | "online" | "offline" | "auth_required" | "no_model" | "rate_limited";
  baseUrl: string; models: ReasoningModel[]; selectedModel?: string; actualModel?: string;
  fallbackReason?: string; effort?: ReasoningEffort; latencyMs?: number; lastError?: string;
  version?: string; lastCheckedAt?: string; retryAfterMs?: number;
  authMode?: "chatgpt" | "none" | "unsupported"; planType?: string;
  executable?: string; queuedRequests?: number;
  quota: Record<string, string>;
}
export interface ContextFact { id: string; segmentId: string; kind: "amount_date" | "commitment" | "question" | "entity"; text: string; createdAt: string }
export interface MeetingContextState {
  sessionId: string; goal: string; notes: string; rollingSummary: string;
  facts: ContextFact[]; openQuestions: string[]; confirmedFacts: string[];
  disputedFacts: string[]; commitments: string[]; decisions: string[]; nextActions: string[];
  lastCompressedAt: number; processedIds: string[]; lastResult?: CopilotResult;
}
export interface ReasoningContext {
  sessionId: string; mode: ESCopilotMode; goal: string; notes: string; rollingSummary: string;
  recentTranscript: TranscriptSegment[]; facts: ContextFact[]; openQuestions: string[];
  confirmedFacts: string[]; disputedFacts: string[]; commitments: string[]; decisions: string[];
  nextActions: string[]; omittedFactCount: number;
}
export interface ReasoningRequest {
  context: ReasoningContext; action: ReasoningAction; effort: ReasoningEffort; query?: string;
}
export interface ReasoningResult {
  output: CopilotResult; model: string; effort: ReasoningEffort; latencyMs: number;
  fallbackReason?: string; createdAt: string;
}
export interface CopilotSnapshot {
  sessionId?: string; settings: ReasoningSettings; provider: ReasoningProviderStatus;
  status: "idle" | "running" | "pending" | "paused" | "offline";
  sessionStatus: "active" | "paused" | "ended";
  result?: ReasoningResult; context?: MeetingContextState;
  error?: string; preflight: { asr: boolean; audio: boolean; reasoning: boolean };
  hotkeyErrors: string[];
}
export function redactReasoningError(message: string, secrets: string[] = []): string {
  let result = message;
  for (const secret of secrets.filter(Boolean)) result = result.split(secret).join("[redacted]");
  return result.replace(/Bearer\s+[^\s"']+/gi, "Bearer [redacted]")
    .replace(/(?:sk-|gsk_|eyJ)[A-Za-z0-9_.-]{12,}/g, "[redacted]")
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|cookie|authorization|memory[_-]?key)["']?\s*[:=]\s*)[^,\n]+/gi, "$1[redacted]").slice(0, 600);
}

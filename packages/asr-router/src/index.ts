import { randomUUID } from "node:crypto";
import { OpenAiAsr, type AudioBudget } from "./openai";
export { OpenAiAsr, meteredWav } from "./openai";
import type { AppSettings, ASRProviderId, ESCopilotMode, MemoryItem, ProviderHealth, Speaker, TranscriptSegment } from "@escopilot/shared";

export type ASRLanguage = "auto" | "en" | "zh";
export type GroqASRModel = "whisper-large-v3-turbo" | "whisper-large-v3";

export interface AudioChunk {
  sessionId: string;
  speaker: Speaker;
  source: TranscriptSegment["source"];
  mimeType: string;
  fileName: string;
  data: Buffer;
  language?: ASRLanguage;
  prompt?: string;
  startMs?: number;
  endMs?: number;
}

export interface ASRTranscriptSegment {
  text: string;
  startMs?: number;
  endMs?: number;
  confidence?: number;
}

export interface ASRTranscript {
  providerId: ASRProviderId;
  model?: string;
  text: string;
  language: "en" | "zh" | "mixed" | "unknown";
  confidence?: number;
  segments: ASRTranscriptSegment[];
}

export interface ASRProvider {
  id: ASRProviderId;
  label: string;
  transcribe(chunk: AudioChunk): Promise<ASRTranscript>;
  health(): Promise<ProviderHealth>;
}

export interface ASRPromptInput {
  mode: ESCopilotMode;
  meetingGoalZh?: string;
  glossary?: Array<Pick<MemoryItem, "type" | "contentZh" | "contentEn">>;
}

function blobPartFromBuffer(data: Buffer): Uint8Array<ArrayBuffer> {
  return new Uint8Array(data);
}

export class GroqASRProvider implements ASRProvider {
  id: ASRProviderId;
  label: string;

  constructor(private config: { apiKey?: string; model: GroqASRModel; baseUrl?: string; timeoutMs?: number }) {
    this.id = config.model === "whisper-large-v3" ? "groq-whisper-large-v3" : "groq-whisper-large-v3-turbo";
    this.label = `Groq ${config.model}`;
  }

  async health(): Promise<ProviderHealth> {
    return { providerId: this.id, ok: Boolean(this.config.apiKey), message: this.config.apiKey ? "configured" : "GROQ_API_KEY missing" };
  }

  async transcribe(chunk: AudioChunk): Promise<ASRTranscript> {
    if (!this.config.apiKey) throw new Error("GROQ_API_KEY is missing");

    const form = new FormData();
    form.append("file", new Blob([blobPartFromBuffer(chunk.data)], { type: chunk.mimeType || "audio/wav" }), chunk.fileName || "audio.wav");
    form.append("model", this.config.model);
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "segment");
    if (chunk.language && chunk.language !== "auto") form.append("language", chunk.language);
    if (chunk.prompt) form.append("prompt", chunk.prompt.slice(0, 2000));

    const res = await fetch(`${(this.config.baseUrl ?? "https://api.groq.com/openai/v1").replace(/\/$/, "")}/audio/transcriptions`, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${this.config.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 30000),
    });
    if (!res.ok) throw new Error(`Groq ASR HTTP ${res.status}`);

    const json = (await res.json()) as {
      text?: string;
      language?: string;
      duration?: number;
      segments?: Array<{ text?: string; start?: number; end?: number; avg_logprob?: number; no_speech_prob?: number }>;
    };
    const text = (json.text ?? "").trim();
    const segments = normalizeGroqSegments(json.segments, text, chunk.startMs, json.duration);
    return {
      providerId: this.id,
      model: this.config.model,
      text,
      language: normalizeLanguage(json.language ?? chunk.language),
      segments,
    };
  }
}

export class LocalQwenASRProvider implements ASRProvider {
  id: ASRProviderId = "local-qwen3-asr";
  label = "Local Qwen3-ASR";
  constructor(private config: { enabled: boolean; baseUrl: string; apiKey?: string; model: string; timeoutMs?: number }) {}

  async health(): Promise<ProviderHealth> {
    if (!this.config.enabled) return { providerId: this.id, ok: false, message: "disabled; set ESCOPILOT_LOCAL_ASR_ENABLED=true to enable" };
    const started = Date.now();
    try {
      const res = await fetch(`${this.config.baseUrl.replace(/\/$/, "")}/health`, {
        headers: this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : undefined,
        signal: AbortSignal.timeout(Math.min(this.config.timeoutMs ?? 60000, 8000)),
      });
      const text = await res.text();
      return { providerId: this.id, ok: res.ok, latencyMs: Date.now() - started, message: res.ok ? text.slice(0, 200) : `HTTP ${res.status}: ${text.slice(0, 200)}` };
    } catch (err) {
      return { providerId: this.id, ok: false, latencyMs: Date.now() - started, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async transcribe(chunk: AudioChunk): Promise<ASRTranscript> {
    if (!this.config.enabled) throw new Error("Local ASR is disabled. Set ESCOPILOT_LOCAL_ASR_ENABLED=true after configuring the local ASR runtime.");

    const form = new FormData();
    form.append("file", new Blob([blobPartFromBuffer(chunk.data)], { type: chunk.mimeType || "audio/wav" }), chunk.fileName || "audio.wav");
    form.append("model", this.config.model);
    if (chunk.language && chunk.language !== "auto") form.append("language", chunk.language);
    if (chunk.prompt) form.append("prompt", chunk.prompt.slice(0, 2000));

    const res = await fetch(`${this.config.baseUrl.replace(/\/$/, "")}/transcribe`, {
      method: "POST",
      headers: this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : undefined,
      body: form,
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 60000),
    });
    const textBody = await res.text();
    let json: {
      text?: string;
      language?: string;
      segments?: Array<{ text?: string; start?: number; end?: number; start_ms?: number; end_ms?: number; confidence?: number }>;
      error?: string;
    };
    try {
      json = textBody ? JSON.parse(textBody) : {};
    } catch {
      throw new Error(`Local ASR returned non-JSON response: ${textBody.slice(0, 300)}`);
    }
    if (!res.ok || json.error) throw new Error(json.error || `Local ASR HTTP ${res.status}: ${textBody.slice(0, 500)}`);
    const text = (json.text ?? "").trim();
    return {
      providerId: this.id,
      model: this.config.model,
      text,
      language: normalizeLanguage(json.language ?? chunk.language),
      segments: normalizeLocalSegments(json.segments, text, chunk.startMs),
    };
  }
}

export class ASRRouter {
  private providers = new Map<ASRProviderId, ASRProvider>();
  constructor(providers: ASRProvider[]) { for (const p of providers) this.providers.set(p.id, p); }
  listProviders(): string[] { return [...this.providers.keys()]; }
  healthOf(providerId: ASRProviderId) { return this.providers.get(providerId)?.health(); }
  async health(): Promise<ProviderHealth[]> { return Promise.all([...this.providers.values()].map((p) => p.health())); }
  async transcribe(providerId: ASRProviderId, chunk: AudioChunk): Promise<ASRTranscript> {
    const provider = this.providers.get(providerId);
    if (!provider) throw new Error(`ASR provider not available: ${providerId}`);
    return provider.transcribe(chunk);
  }
  async transcribeToTranscriptSegments(providerId: ASRProviderId, chunk: AudioChunk): Promise<TranscriptSegment[]> {
    const transcript = await this.transcribe(providerId, chunk);
    return transcriptToSegments(transcript, chunk);
  }
}

export function createASRRouterFromEnv(settings?: Pick<AppSettings, "localAsrEnabled" | "localAsrBaseUrl" | "localAsrApiKey" | "localAsrModel" | "localAsrTimeoutMs">, budget?: AudioBudget): ASRRouter {
  const groqKey = process.env.GROQ_API_KEY || undefined;
  const groqTimeoutMs = Number(process.env.GROQ_ASR_TIMEOUT_MS ?? "30000");
  return new ASRRouter([
    new OpenAiAsr(process.env.OPENAI_API_KEY?.trim(), budget),
    new GroqASRProvider({ apiKey: groqKey, model: "whisper-large-v3-turbo", timeoutMs: groqTimeoutMs }),
    new GroqASRProvider({ apiKey: groqKey, model: "whisper-large-v3", timeoutMs: groqTimeoutMs }),
    new LocalQwenASRProvider({
      enabled: settings?.localAsrEnabled ?? process.env.ESCOPILOT_LOCAL_ASR_ENABLED === "true",
      baseUrl: settings?.localAsrBaseUrl ?? process.env.LOCAL_ASR_BASE_URL ?? "http://127.0.0.1:18765",
      apiKey: settings?.localAsrApiKey ?? (process.env.LOCAL_ASR_API_KEY || undefined),
      model: settings?.localAsrModel ?? process.env.LOCAL_ASR_MODEL ?? "qwen3-asr-1.7b",
      timeoutMs: settings?.localAsrTimeoutMs ?? Number(process.env.LOCAL_ASR_TIMEOUT_MS ?? "60000"),
    }),
  ]);
}

export function buildASRPrompt(input: ASRPromptInput): string {
  const lines = [
    `ESCopilot mode: ${input.mode}.`,
    "Transcribe the language actually spoken. Preserve names, amounts, dates, and technical terms without assuming a topic.",
  ];
  if (input.meetingGoalZh) lines.push(`Meeting goal/context: ${input.meetingGoalZh}`);
  const glossary = input.glossary?.filter((item) => item.type === "glossary" || item.contentEn || item.contentZh).slice(0, 20) ?? [];
  if (glossary.length) {
    lines.push("Session glossary:");
    for (const item of glossary) lines.push(`- ${item.contentZh}${item.contentEn ? ` / ${item.contentEn}` : ""}`);
  }
  return lines.join("\n");
}

export function transcriptToSegments(transcript: ASRTranscript, chunk: AudioChunk): TranscriptSegment[] {
  const createdAt = new Date().toISOString();
  const rawSegments = transcript.segments.length ? transcript.segments : [{ text: transcript.text, startMs: chunk.startMs, endMs: chunk.endMs }];
  return rawSegments
    .map((segment) => ({
      id: randomUUID(),
      sessionId: chunk.sessionId,
      speaker: chunk.speaker,
      source: chunk.source,
      language: transcript.language,
      text: segment.text.trim(),
      startMs: segment.startMs,
      endMs: segment.endMs,
      confidence: segment.confidence,
      createdAt,
    }))
    .filter((segment) => segment.text.length > 0);
}

function normalizeGroqSegments(
  segments: Array<{ text?: string; start?: number; end?: number; avg_logprob?: number }> | undefined,
  fallbackText: string,
  offsetMs = 0,
  durationSeconds?: number,
): ASRTranscriptSegment[] {
  if (!segments?.length) {
    return fallbackText ? [{ text: fallbackText, startMs: offsetMs, endMs: typeof durationSeconds === "number" ? offsetMs + Math.round(durationSeconds * 1000) : undefined }] : [];
  }
  return segments
    .map((segment) => ({
      text: (segment.text ?? "").trim(),
      startMs: typeof segment.start === "number" ? offsetMs + Math.round(segment.start * 1000) : undefined,
      endMs: typeof segment.end === "number" ? offsetMs + Math.round(segment.end * 1000) : undefined,
      confidence: confidenceFromLogprob(segment.avg_logprob),
    }))
    .filter((segment) => segment.text.length > 0);
}

function normalizeLocalSegments(
  segments: Array<{ text?: string; start?: number; end?: number; start_ms?: number; end_ms?: number; confidence?: number }> | undefined,
  fallbackText: string,
  offsetMs = 0,
): ASRTranscriptSegment[] {
  if (!segments?.length) return fallbackText ? [{ text: fallbackText, startMs: offsetMs }] : [];
  return segments
    .map((segment) => {
      const startMs = typeof segment.start_ms === "number" ? segment.start_ms : typeof segment.start === "number" ? Math.round(segment.start * 1000) : undefined;
      const endMs = typeof segment.end_ms === "number" ? segment.end_ms : typeof segment.end === "number" ? Math.round(segment.end * 1000) : undefined;
      return {
        text: (segment.text ?? "").trim(),
        startMs: startMs === undefined ? undefined : offsetMs + startMs,
        endMs: endMs === undefined ? undefined : offsetMs + endMs,
        confidence: segment.confidence,
      };
    })
    .filter((segment) => segment.text.length > 0);
}

function confidenceFromLogprob(avgLogprob?: number): number | undefined {
  if (typeof avgLogprob !== "number") return undefined;
  return Math.max(0, Math.min(1, Math.exp(avgLogprob)));
}

function normalizeLanguage(language?: string): ASRTranscript["language"] {
  const lower = language?.toLowerCase() ?? "";
  if (["en", "english"].includes(lower)) return "en";
  if (["zh", "chinese", "mandarin", "yue", "cantonese"].includes(lower)) return "zh";
  if (!lower || lower === "auto") return "unknown";
  return "mixed";
}

import type { ASRProviderId, ESCopilotMode, ReplyOption } from "./types";

export interface LiveChunkMeta {
  source: "system" | "mic";
  path: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  rms: number;
}

export interface LiveQueueSettings {
  maxQueue: number;
  silentRmsThreshold: number;
  saveAudioDebug: boolean;
}

export const PERMANENT_SAFE_REPLIES: ReplyOption[] = [
  { label_zh: "请重复", english: "Could you please repeat that more slowly?", tone: "clarify" },
  { label_zh: "请简单解释", english: "Could you explain that in simpler terms?", tone: "clarify" },
  { label_zh: "请书面确认", english: "Could you please send that to me in writing?", tone: "conservative" },
  { label_zh: "先不口头同意", english: "I'd like to review it in writing before I agree.", tone: "firm" },
];

export function isSensitiveMode(mode: ESCopilotMode): boolean {
  return mode === "doctor" || mode === "lawyer" || mode === "accountant";
}

export function isGroqProvider(providerId: ASRProviderId): boolean {
  return providerId === "groq-whisper-large-v3-turbo" || providerId === "groq-whisper-large-v3";
}

export function assertAudioPolicy(mode: ESCopilotMode, provider: ASRProviderId, groqConfirmedAt?: string): void {
  if (mode === "court-safe") throw new Error("Court Safe Mode uses manual transcript only.");
  if (isSensitiveMode(mode) && provider === "openai-gpt-transcribe") throw new Error("OpenAI audio upload is disabled in private meeting modes.");
  if (requiresGroqConfirmation(mode, provider, groqConfirmedAt)) throw new Error("Confirm Groq audio upload for this sensitive session first.");
}

export function needsChineseTranslation(segment: { text: string; language: string }): boolean {
  const letters = segment.text.match(/\p{L}/gu) ?? [];
  if (!letters.length) return false;
  if (letters.some(letter => !/\p{Script=Han}/u.test(letter))) {
    // Leave a Chinese sentence containing a product name or acronym alone,
    // but translate a whole English clause even in a Chinese-tagged chunk.
    if (segment.language !== "mixed" && /\p{Script=Han}/u.test(segment.text) &&
        letters.every(c => /[\p{Script=Han}\p{Script=Latin}]/u.test(c)) &&
        (segment.text.match(/\p{Script=Latin}+/gu)?.length ?? 0) <= 2) return false;
    return true;
  }
  return segment.language === "mixed";
}

export function defaultASRProviderForMode(mode: ESCopilotMode, localAsrEnabled: boolean): ASRProviderId {
  if (mode === "court-safe") return localAsrEnabled ? "local-qwen3-asr" : "groq-whisper-large-v3-turbo";
  if (isSensitiveMode(mode) && localAsrEnabled) return "local-qwen3-asr";
  return "groq-whisper-large-v3-turbo";
}

export function requiresGroqConfirmation(mode: ESCopilotMode, providerId: ASRProviderId, confirmedAt?: string): boolean {
  return isSensitiveMode(mode) && isGroqProvider(providerId) && !confirmedAt;
}

export function isSilentChunk(chunk: Pick<LiveChunkMeta, "rms">, settings: Pick<LiveQueueSettings, "silentRmsThreshold" | "saveAudioDebug">): boolean {
  return !settings.saveAudioDebug && chunk.rms < settings.silentRmsThreshold;
}

export function enqueueLiveChunk<T extends LiveChunkMeta>(queue: T[], chunk: T, settings: LiveQueueSettings): { accepted: boolean; dropped: T[]; skippedNew: boolean; queue: T[]; warning?: string } {
  const nextQueue = [...queue];
  const dropped: T[] = [];

  if (nextQueue.length >= settings.maxQueue) {
    const silentIndex = nextQueue.findIndex((item) => isSilentChunk(item, settings));
    if (silentIndex >= 0) {
      const [removed] = nextQueue.splice(silentIndex, 1);
      if (removed) dropped.push(removed);
    }
  }

  if (nextQueue.length >= settings.maxQueue) {
    return {
      accepted: false,
      dropped,
      skippedNew: true,
      queue: nextQueue,
      warning: `ASR queue is full (${settings.maxQueue}); skipped new chunk until queue recovers.`,
    };
  }

  nextQueue.push(chunk);
  return { accepted: true, dropped, skippedNew: false, queue: nextQueue };
}

export function removeRepeatedPrefix(previous: string, next: string): string {
  const originalNext = next.trim();
  if (!previous.trim() || !originalNext) return originalNext;

  const previousWords = previous.trim().split(/\s+/).filter(Boolean);
  const nextWords = originalNext.split(/\s+/).filter(Boolean);
  const maxWords = Math.min(16, previousWords.length, nextWords.length);
  for (let count = maxWords; count >= 5; count--) {
    const previousTail = normalizeForOverlap(previousWords.slice(-count).join(" "));
    const nextHead = normalizeForOverlap(nextWords.slice(0, count).join(" "));
    if (previousTail && previousTail === nextHead) return nextWords.slice(count).join(" ");
  }

  return originalNext;
}

export function normalizeForOverlap(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~，。！？；：“”‘’（）【】]/g, "")
    .replace(/\s+/g, " ");
}

export function shouldRetryASRError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /fetch failed|timeout|timed out|network|ECONNRESET|ECONNREFUSED|HTTP 408|HTTP 409|HTTP 425|HTTP 429|HTTP 500|HTTP 502|HTTP 503|HTTP 504/i.test(message);
}

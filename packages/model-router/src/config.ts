import type { AppSettings, ESCopilotMode, LLMProviderId, TaskType } from "@escopilot/shared";
import { reasoningSettingsFromEnv } from "./reasoning/omniroute";

const VALID_MODES: ESCopilotMode[] = ["general", "builder", "lawyer", "accountant", "doctor", "court-safe"];

export interface ProviderConfig {
  id: LLMProviderId;
  label: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs: number;
  supportsJsonMode: boolean;
  supportsThinkingToggle: boolean;
}

export function settingsFromEnv(env: Record<string, string | undefined> = process.env): AppSettings {
  return {
    defaultMode: normalizeMode(env.ESCOPILOT_DEFAULT_MODE),
    reasoning: reasoningSettingsFromEnv(env),
    homeLlamaBaseUrl: env.HOME_LLAMA_BASE_URL ?? "http://127.0.0.1:8080/v1",
    homeLlamaApiKey: env.HOME_LLAMA_API_KEY ?? "",
    homeLlamaModel: env.HOME_LLAMA_MODEL ?? "qwen36-q4km",
    homeLlamaSupportsThinkingToggle: env.HOME_LLAMA_SUPPORTS_THINKING_TOGGLE !== "false",
    homeLlamaTimeoutMs: numberFromEnv(env, "HOME_LLAMA_TIMEOUT_MS", 20000),
    onlineApiBaseUrl: env.ONLINE_API_BASE_URL || undefined,
    onlineApiKey: env.ONLINE_API_KEY || undefined,
    onlineApiModel: env.ONLINE_API_MODEL || undefined,
    groqApiKey: env.GROQ_API_KEY || undefined,
    groqAsrModel: (env.GROQ_ASR_MODEL ?? env.GROQ_STT_MODEL) === "whisper-large-v3" ? "whisper-large-v3" : "whisper-large-v3-turbo",
    groqAsrTimeoutMs: numberFromEnv(env, "GROQ_ASR_TIMEOUT_MS", 30000),
    localAsrEnabled: env.ESCOPILOT_LOCAL_ASR_ENABLED === "true",
    localAsrBaseUrl: env.LOCAL_ASR_BASE_URL ?? "http://127.0.0.1:18765",
    localAsrApiKey: env.LOCAL_ASR_API_KEY || undefined,
    localAsrModel: env.LOCAL_ASR_MODEL ?? "qwen3-asr-1.7b",
    localAsrTimeoutMs: numberFromEnv(env, "LOCAL_ASR_TIMEOUT_MS", 60000),
    storageDir: env.ESCOPILOT_STORAGE_DIR ?? "./storage",
    exportDir: env.ESCOPILOT_EXPORT_DIR ?? "./exports",
    cloudFallbackAllowed: false,
    mockEnabled: env.ESCOPILOT_ENABLE_MOCK === "true",
    saveAudioDebug: env.ESCOPILOT_SAVE_AUDIO_DEBUG === "true",
    asrTestFile: env.ESCOPILOT_ASR_TEST_FILE || undefined,
    audioChunkSeconds: numberFromEnv(env, "ESCOPILOT_AUDIO_CHUNK_SECONDS", 8),
    audioOverlapMs: numberFromEnv(env, "ESCOPILOT_AUDIO_OVERLAP_MS", 500),
    audioTempDir: env.ESCOPILOT_AUDIO_TEMP_DIR ?? "./storage/audio-temp",
    audioVadEnabled: env.ESCOPILOT_AUDIO_VAD_ENABLED === "true",
    audioVadRmsThreshold: numberFromEnv(env, "ESCOPILOT_AUDIO_VAD_RMS_THRESHOLD", 0.008),
    audioForceChunk: env.ESCOPILOT_AUDIO_FORCE_CHUNK !== "false",
    liveAsrMaxQueue: numberFromEnv(env, "ESCOPILOT_LIVE_ASR_MAX_QUEUE", 3),
    silentRmsThreshold: numberFromEnv(env, "ESCOPILOT_SILENT_RMS_THRESHOLD", 0.006),
    minTranscriptChars: numberFromEnv(env, "ESCOPILOT_MIN_TRANSCRIPT_CHARS", 4),
  };
}

export function buildProviderConfigs(settings: AppSettings): ProviderConfig[] {
  const providers: ProviderConfig[] = [
    {
      id: "codex-app-server", label: "Codex App Server / ChatGPT subscription",
      baseUrl: "stdio://",
      timeoutMs: settings.reasoning?.quickTimeoutMs ?? 30000,
      supportsJsonMode: false, supportsThinkingToggle: false,
    },
    {
      id: "home-qwen-llamacpp",
      label: "Home Qwen via llama.cpp",
      baseUrl: settings.homeLlamaBaseUrl,
      apiKey: settings.homeLlamaApiKey,
      model: settings.homeLlamaModel,
      timeoutMs: settings.homeLlamaTimeoutMs,
      supportsJsonMode: true,
      supportsThinkingToggle: settings.homeLlamaSupportsThinkingToggle,
    },
  ];
  if (settings.mockEnabled) {
    providers.push({ id: "mock-llm", label: "Mock LLM", timeoutMs: 100, supportsJsonMode: true, supportsThinkingToggle: false });
  }
  if (settings.onlineApiBaseUrl && settings.onlineApiModel) {
    providers.push({
      id: "online-api",
      label: "Online API",
      baseUrl: settings.onlineApiBaseUrl,
      apiKey: settings.onlineApiKey,
      model: settings.onlineApiModel,
      timeoutMs: 20000,
      supportsJsonMode: true,
      supportsThinkingToggle: false,
    });
  }
  return providers;
}

export function isLiveTask(task: TaskType): boolean {
  return ["realtime_summary", "background_explanation", "reply_options"].includes(task);
}

function numberFromEnv(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const parsed = Number(env[name]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeMode(value: string | undefined): ESCopilotMode {
  // Existing builder sessions keep their context; ordinary new meetings infer it.
  if (value === "builder") return "general";
  return VALID_MODES.includes(value as ESCopilotMode) ? value as ESCopilotMode : "general";
}

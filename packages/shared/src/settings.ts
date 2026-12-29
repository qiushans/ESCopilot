import type { AppSettings, ESCopilotMode } from "./types";
import type { ReasoningSettings } from "./reasoning";

export type CapturePresetSetting = "video-meeting" | "in-person" | "both";

export interface UserSettingsOverrides {
  reasoning?: Partial<ReasoningSettings>;
  meeting?: {
    defaultMode?: ESCopilotMode;
  };
  homeQwen?: {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    timeoutMs?: number;
  };
  groqAsr?: {
    apiKey?: string;
    defaultModel?: "whisper-large-v3-turbo" | "whisper-large-v3";
    timeoutMs?: number;
  };
  localAsr?: {
    enabled?: boolean;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    timeoutMs?: number;
  };
  audioCapture?: {
    chunkSeconds?: number;
    overlapMs?: number;
    vadEnabled?: boolean;
    vadRmsThreshold?: number;
    forceChunk?: boolean;
    tempDir?: string;
    saveAudioDebug?: boolean;
    maxQueueLength?: number;
    presetDefaults?: Partial<Record<ESCopilotMode, CapturePresetSetting>>;
  };
  storageExport?: {
    storageDir?: string;
    exportDir?: string;
  };
  privacySafety?: {
    cloudFallbackSensitiveOff?: boolean;
  };
  debug?: {
    verboseLogs?: boolean;
  };
}

export interface RuntimePathInput {
  repoRoot: string;
  userDataDir?: string;
  packaged?: boolean;
  env?: Record<string, string | undefined>;
  pathAvailable?: (path: string) => boolean;
}

export interface RuntimePaths {
  dataDir: string;
  settingsPath: string;
  logsDir: string;
  storageDir: string;
  audioTempDir: string;
  exportDir: string;
  warnings?: string[];
}

export interface SettingsDiagnostics {
  meeting: {
    defaultMode: ESCopilotMode;
  };
  homeQwen: {
    baseUrl: string;
    model: string;
    timeoutMs: number;
    apiKeyExists: boolean;
    apiKeyMasked: string;
  };
  groqAsr: {
    defaultModel: AppSettings["groqAsrModel"];
    timeoutMs: number;
    apiKeyExists: boolean;
    apiKeyMasked: string;
  };
  localAsr: {
    enabled: boolean;
    baseUrl: string;
    model: string;
    timeoutMs: number;
    apiKeyExists: boolean;
    apiKeyMasked: string;
  };
  audioCapture: {
    chunkSeconds: number;
    overlapMs: number;
    vadEnabled: boolean;
    vadRmsThreshold: number;
    forceChunk: boolean;
    tempDir: string;
    saveAudioDebug: boolean;
    maxQueueLength: number;
  };
  storageExport: {
    storageDir: string;
    exportDir: string;
  };
  privacySafety: {
    cloudFallbackAllowed: boolean;
    mockEnabled: boolean;
  };
}

export function maskSecret(value?: string): string {
  if (!value) return "";
  if (value.length <= 8) return "********";
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

export function validateUserSettingsOverrides(overrides: UserSettingsOverrides): string[] {
  const errors: string[] = [];
  if (overrides.meeting?.defaultMode && !["general", "builder", "lawyer", "accountant", "doctor", "court-safe"].includes(overrides.meeting.defaultMode)) {
    errors.push("Default meeting context must be general, builder, lawyer, accountant, doctor, or court-safe.");
  }
  validateUrl(overrides.homeQwen?.baseUrl, "Home Qwen base URL", errors);
  validateUrl(overrides.localAsr?.baseUrl, "Local ASR base URL", errors);
  validatePositiveNumber(overrides.homeQwen?.timeoutMs, "Home Qwen timeout", errors, 1000, 300000);
  validatePositiveNumber(overrides.groqAsr?.timeoutMs, "Groq ASR timeout", errors, 1000, 300000);
  validatePositiveNumber(overrides.localAsr?.timeoutMs, "Local ASR timeout", errors, 1000, 600000);
  validatePositiveNumber(overrides.audioCapture?.chunkSeconds, "Audio chunk seconds", errors, 3, 120);
  validatePositiveNumber(overrides.audioCapture?.overlapMs, "Audio overlap ms", errors, 0, 10000);
  validatePositiveNumber(overrides.audioCapture?.vadRmsThreshold, "VAD RMS threshold", errors, 0, 1);
  validatePositiveNumber(overrides.audioCapture?.maxQueueLength, "Max ASR queue length", errors, 1, 20);

  if (overrides.homeQwen?.model !== undefined && !overrides.homeQwen.model.trim()) {
    errors.push("Home Qwen model cannot be empty.");
  }
  if (overrides.groqAsr?.defaultModel && !["whisper-large-v3-turbo", "whisper-large-v3"].includes(overrides.groqAsr.defaultModel)) {
    errors.push("Groq ASR model must be whisper-large-v3-turbo or whisper-large-v3.");
  }
  if (overrides.localAsr?.model !== undefined && !overrides.localAsr.model.trim()) {
    errors.push("Local ASR model cannot be empty when configured.");
  }
  if (overrides.audioCapture?.tempDir !== undefined && !overrides.audioCapture.tempDir.trim()) {
    errors.push("Audio temp directory cannot be empty.");
  }
  if (overrides.storageExport?.storageDir !== undefined && !overrides.storageExport.storageDir.trim()) {
    errors.push("Storage directory cannot be empty.");
  }
  if (overrides.storageExport?.exportDir !== undefined && !overrides.storageExport.exportDir.trim()) {
    errors.push("Export directory cannot be empty.");
  }
  return errors;
}

export function applySettingsOverridesToEnv(overrides: UserSettingsOverrides, env: Record<string, string | undefined>): void {
  setEnv(env, "ESCOPILOT_DEFAULT_MODE", overrides.meeting?.defaultMode);
  setEnv(env, "HOME_LLAMA_BASE_URL", overrides.homeQwen?.baseUrl);
  setEnv(env, "HOME_LLAMA_API_KEY", overrides.homeQwen?.apiKey);
  setEnv(env, "HOME_LLAMA_MODEL", overrides.homeQwen?.model);
  setEnv(env, "HOME_LLAMA_TIMEOUT_MS", numberToString(overrides.homeQwen?.timeoutMs));
  setEnv(env, "GROQ_API_KEY", overrides.groqAsr?.apiKey);
  setEnv(env, "GROQ_ASR_MODEL", overrides.groqAsr?.defaultModel);
  setEnv(env, "GROQ_ASR_TIMEOUT_MS", numberToString(overrides.groqAsr?.timeoutMs));
  setEnv(env, "ESCOPILOT_LOCAL_ASR_ENABLED", booleanToString(overrides.localAsr?.enabled));
  setEnv(env, "LOCAL_ASR_BASE_URL", overrides.localAsr?.baseUrl);
  setEnv(env, "LOCAL_ASR_API_KEY", overrides.localAsr?.apiKey);
  setEnv(env, "LOCAL_ASR_MODEL", overrides.localAsr?.model);
  setEnv(env, "LOCAL_ASR_TIMEOUT_MS", numberToString(overrides.localAsr?.timeoutMs));
  setEnv(env, "ESCOPILOT_AUDIO_CHUNK_SECONDS", numberToString(overrides.audioCapture?.chunkSeconds));
  setEnv(env, "ESCOPILOT_AUDIO_OVERLAP_MS", numberToString(overrides.audioCapture?.overlapMs));
  setEnv(env, "ESCOPILOT_AUDIO_VAD_ENABLED", booleanToString(overrides.audioCapture?.vadEnabled));
  setEnv(env, "ESCOPILOT_AUDIO_VAD_RMS_THRESHOLD", numberToString(overrides.audioCapture?.vadRmsThreshold));
  setEnv(env, "ESCOPILOT_AUDIO_FORCE_CHUNK", booleanToString(overrides.audioCapture?.forceChunk));
  setEnv(env, "ESCOPILOT_AUDIO_TEMP_DIR", overrides.audioCapture?.tempDir);
  setEnv(env, "ESCOPILOT_SAVE_AUDIO_DEBUG", booleanToString(overrides.audioCapture?.saveAudioDebug));
  setEnv(env, "ESCOPILOT_LIVE_ASR_MAX_QUEUE", numberToString(overrides.audioCapture?.maxQueueLength));
  setEnv(env, "ESCOPILOT_STORAGE_DIR", overrides.storageExport?.storageDir);
  setEnv(env, "ESCOPILOT_EXPORT_DIR", overrides.storageExport?.exportDir);
  setEnv(env, "ESCOPILOT_VERBOSE_LOGS", booleanToString(overrides.debug?.verboseLogs));
}

export function mergeSettingsOverrides(current: UserSettingsOverrides, incoming: UserSettingsOverrides): UserSettingsOverrides {
  return {
    reasoning: { ...current.reasoning, ...incoming.reasoning },
    meeting: mergeSection(current.meeting, incoming.meeting),
    homeQwen: mergeSection(current.homeQwen, incoming.homeQwen),
    groqAsr: mergeSection(current.groqAsr, incoming.groqAsr),
    localAsr: mergeSection(current.localAsr, incoming.localAsr),
    audioCapture: {
      ...current.audioCapture,
      ...incoming.audioCapture,
      presetDefaults: {
        ...current.audioCapture?.presetDefaults,
        ...incoming.audioCapture?.presetDefaults,
      },
    },
    storageExport: mergeSection(current.storageExport, incoming.storageExport),
    privacySafety: mergeSection(current.privacySafety, incoming.privacySafety),
    debug: mergeSection(current.debug, incoming.debug),
  };
}

export function publicSettingsOverrides(settings: UserSettingsOverrides): UserSettingsOverrides {
  const safe = structuredClone(settings);
  for (const section of [safe.homeQwen, safe.groqAsr, safe.localAsr]) {
    if (section) delete section.apiKey;
  }
  return safe;
}

export function settingsDiagnostics(settings: AppSettings): SettingsDiagnostics {
  return {
    meeting: {
      defaultMode: settings.defaultMode,
    },
    homeQwen: {
      baseUrl: settings.homeLlamaBaseUrl,
      model: settings.homeLlamaModel,
      timeoutMs: settings.homeLlamaTimeoutMs,
      apiKeyExists: Boolean(settings.homeLlamaApiKey),
      apiKeyMasked: maskSecret(settings.homeLlamaApiKey),
    },
    groqAsr: {
      defaultModel: settings.groqAsrModel,
      timeoutMs: settings.groqAsrTimeoutMs,
      apiKeyExists: Boolean(settings.groqApiKey),
      apiKeyMasked: maskSecret(settings.groqApiKey),
    },
    localAsr: {
      enabled: settings.localAsrEnabled,
      baseUrl: settings.localAsrBaseUrl,
      model: settings.localAsrModel,
      timeoutMs: settings.localAsrTimeoutMs,
      apiKeyExists: Boolean(settings.localAsrApiKey),
      apiKeyMasked: maskSecret(settings.localAsrApiKey),
    },
    audioCapture: {
      chunkSeconds: settings.audioChunkSeconds,
      overlapMs: settings.audioOverlapMs,
      vadEnabled: settings.audioVadEnabled,
      vadRmsThreshold: settings.audioVadRmsThreshold,
      forceChunk: settings.audioForceChunk,
      tempDir: settings.audioTempDir,
      saveAudioDebug: settings.saveAudioDebug,
      maxQueueLength: settings.liveAsrMaxQueue,
    },
    storageExport: {
      storageDir: settings.storageDir,
      exportDir: settings.exportDir,
    },
    privacySafety: {
      cloudFallbackAllowed: settings.cloudFallbackAllowed,
      mockEnabled: settings.mockEnabled,
    },
  };
}

export function resolveRuntimePaths(input: RuntimePathInput): RuntimePaths {
  const packaged = input.packaged === true;
  const dataDir = packaged ? requireUserData(input.userDataDir) : input.repoRoot;
  const env = input.env ?? {};
  const warnings: string[] = [];
  const storageDir = resolveRuntimeDir({ key: "ESCOPILOT_STORAGE_DIR", value: env.ESCOPILOT_STORAGE_DIR, fallback: joinPath(dataDir, "storage"), baseDir: dataDir, packaged, pathAvailable: input.pathAvailable, warnings });
  const audioTempDir = resolveRuntimeDir({ key: "ESCOPILOT_AUDIO_TEMP_DIR", value: env.ESCOPILOT_AUDIO_TEMP_DIR, fallback: joinPath(dataDir, packaged ? "audio-temp" : "storage/audio-temp"), baseDir: dataDir, packaged, pathAvailable: input.pathAvailable, warnings });
  const exportDir = resolveRuntimeDir({ key: "ESCOPILOT_EXPORT_DIR", value: env.ESCOPILOT_EXPORT_DIR, fallback: joinPath(dataDir, packaged ? "exports" : "exports"), baseDir: dataDir, packaged, pathAvailable: input.pathAvailable, warnings });
  const logsDir = resolveRuntimeDir({ key: "ESCOPILOT_LOG_DIR", value: env.ESCOPILOT_LOG_DIR, fallback: joinPath(dataDir, packaged ? "logs" : "storage/logs"), baseDir: dataDir, packaged, pathAvailable: input.pathAvailable, warnings });
  return {
    dataDir,
    settingsPath: env.ESCOPILOT_SETTINGS_PATH || joinPath(dataDir, packaged ? "config/settings.json" : "storage/settings.json"),
    logsDir,
    storageDir,
    audioTempDir,
    exportDir,
    warnings,
  };
}

function resolveRuntimeDir(input: {
  key: string;
  value?: string;
  fallback: string;
  baseDir: string;
  packaged: boolean;
  pathAvailable?: (path: string) => boolean;
  warnings: string[];
}): string {
  const configured = input.value?.trim();
  const candidate = configured ? resolvePath(input.baseDir, configured) : input.fallback;
  if (input.packaged && input.pathAvailable && !input.pathAvailable(candidate)) {
    input.warnings.push(`${input.key} was unavailable (${candidate}); using ${input.fallback}.`);
    return input.fallback;
  }
  return candidate;
}

function mergeSection<T extends object>(current: T | undefined, incoming: T | undefined): T | undefined {
  if (!current && !incoming) return undefined;
  return { ...(current ?? {}), ...(incoming ?? {}) } as T;
}

function validateUrl(value: string | undefined, label: string, errors: string[]): void {
  if (value === undefined || value.trim() === "") return;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) errors.push(`${label} must be an http or https URL.`);
  } catch {
    errors.push(`${label} must be a valid URL.`);
  }
}

function validatePositiveNumber(value: number | undefined, label: string, errors: string[], min: number, max: number): void {
  if (value === undefined) return;
  if (!Number.isFinite(value) || value < min || value > max) errors.push(`${label} must be between ${min} and ${max}.`);
}

function setEnv(env: Record<string, string | undefined>, key: string, value: string | undefined): void {
  if (value !== undefined) env[key] = value;
}

function numberToString(value: number | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

function booleanToString(value: boolean | undefined): string | undefined {
  return value === undefined ? undefined : String(value);
}

function requireUserData(userDataDir: string | undefined): string {
  if (!userDataDir) throw new Error("userDataDir is required for packaged runtime paths.");
  return userDataDir;
}

function joinPath(root: string, suffix: string): string {
  return `${root.replace(/[\\/]$/, "")}/${suffix}`.replace(/\//g, "\\");
}

function resolvePath(baseDir: string, configuredPath: string): string {
  if (isAbsolutePath(configuredPath)) return configuredPath;
  return joinPath(baseDir, configuredPath);
}

function isAbsolutePath(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value) || value.startsWith("/");
}

import { defaultReasoningSettings, type ReasoningSettings } from "@escopilot/shared";

export function reasoningSettingsFromEnv(env: Record<string, string | undefined> = process.env): ReasoningSettings {
  const d = defaultReasoningSettings;
  const number = (key: string, fallback: number, min: number, max: number) => {
    const n = env[key]?.trim() ? Number(env[key]) : NaN;
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    ...d, hotkeys: { ...d.hotkeys },
    provider: env.ESCOPILOT_REASONING_PROVIDER === "home-qwen-llamacpp" ? "home-qwen-llamacpp" : "codex-app-server",
    baseUrl: "stdio://",
    codexExecutable: env.ESCOPILOT_CODEX_EXECUTABLE || "",
    preferredModel: migrateModelPreference(env.ESCOPILOT_CODEX_MODEL || d.preferredModel),
    fallbackModels: env.ESCOPILOT_CODEX_FALLBACK_MODELS?.split(",").map(s => s.trim()).filter(Boolean) ?? [...d.fallbackModels],
    effort: env.ESCOPILOT_CODEX_REASONING_EFFORT === "ultra" ? "ultra" : env.ESCOPILOT_CODEX_REASONING_EFFORT === "low" ? "low" : d.effort,
    serviceTier: env.ESCOPILOT_CODEX_SERVICE_TIER === "priority" ? "priority" : "default",
    mode: env.ESCOPILOT_REASONING_MODE === "quick" || env.ESCOPILOT_REASONING_MODE === "deep" ? env.ESCOPILOT_REASONING_MODE : "auto",
    intensity: env.ESCOPILOT_COACHING_INTENSITY === "minimal" || env.ESCOPILOT_COACHING_INTENSITY === "active" ? env.ESCOPILOT_COACHING_INTENSITY : "normal",
    quickTimeoutMs: number("ESCOPILOT_CODEX_QUICK_TIMEOUT_MS", d.quickTimeoutMs, 5000, 90000),
    deepTimeoutMs: number("ESCOPILOT_CODEX_DEEP_TIMEOUT_MS", d.deepTimeoutMs, 10000, 180000),
    cooldownMs: number("ESCOPILOT_REASONING_COOLDOWN_MS", d.cooldownMs, 8000, 120000),
  };
}

// Old experimental gateway preferences never silently route back through OmniRoute.
export function migrateReasoningSettings(settings: ReasoningSettings): ReasoningSettings {
  const modelId = (value: string) => value.replace(/^(cx|codex)\//i, "");
  return { ...settings, provider: settings.provider === "omniroute" ? "codex-app-server" : settings.provider, baseUrl: "stdio://",
    effort: settings.effort ?? defaultReasoningSettings.effort,
    preferredModel: migrateModelPreference(modelId(settings.preferredModel)), fallbackModels: settings.fallbackModels.map(modelId) };
}

function migrateModelPreference(model: string): string {
  return model === "auto-astra" ? defaultReasoningSettings.preferredModel : model;
}

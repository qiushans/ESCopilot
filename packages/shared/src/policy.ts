import type { ASRProviderId, ESCopilotMode, LLMProviderId, Sensitivity } from "./types";
import { defaultASRProviderForMode } from "./live";

export function modeToSensitivity(mode: ESCopilotMode): Sensitivity {
  switch (mode) {
    case "doctor": return "medical";
    case "lawyer": return "legal";
    case "accountant": return "financial";
    case "court-safe": return "court";
    default: return "normal";
  }
}

export function defaultASRProvider(mode: ESCopilotMode, localAsrEnabled = false): ASRProviderId {
  return defaultASRProviderForMode(mode, localAsrEnabled);
}

export function defaultLLMProvider(mode: ESCopilotMode): LLMProviderId {
  return "home-qwen-llamacpp";
}

export function defaultCloudAllowed(mode: ESCopilotMode): boolean {
  return mode === "general";
}

export function cloudFallbackForbidden(mode: ESCopilotMode): boolean {
  return ["doctor", "lawyer", "accountant", "court-safe"].includes(mode);
}

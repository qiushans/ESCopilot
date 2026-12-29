import path from "node:path";
import dotenv from "dotenv";
import { settingsFromEnv } from "@escopilot/model-router";
import { applySettingsOverridesToEnv, maskSecret, settingsDiagnostics, validateUserSettingsOverrides, type UserSettingsOverrides } from "@escopilot/shared";

dotenv.config({ path: path.join(process.cwd(), ".env") });

const sample: UserSettingsOverrides = {
  homeQwen: {
    baseUrl: "http://127.0.0.1:8088/v1",
    apiKey: "sample-home-secret",
    model: "sample-qwen",
    timeoutMs: 12345,
  },
  groqAsr: {
    apiKey: "sample-groq-secret",
    defaultModel: "whisper-large-v3",
    timeoutMs: 22222,
  },
  audioCapture: {
    chunkSeconds: 9,
    overlapMs: 800,
    vadEnabled: true,
    vadRmsThreshold: 0.01,
    tempDir: "./storage/audio-temp-smoke",
    saveAudioDebug: false,
    maxQueueLength: 4,
  },
};

const errors = validateUserSettingsOverrides(sample);
if (errors.length) throw new Error(`sample settings should be valid: ${errors.join("; ")}`);

const envCopy: Record<string, string | undefined> = { ...process.env };
applySettingsOverridesToEnv(sample, envCopy);
const effective = settingsFromEnv(envCopy);
const diagnostics = settingsDiagnostics(effective);
const diagnosticsText = JSON.stringify(diagnostics);

if (effective.homeLlamaBaseUrl !== sample.homeQwen?.baseUrl) throw new Error("Home Qwen base URL override did not win over env.");
if (effective.homeLlamaModel !== sample.homeQwen?.model) throw new Error("Home Qwen model override did not win over env.");
if (effective.homeLlamaTimeoutMs !== sample.homeQwen?.timeoutMs) throw new Error("Home Qwen timeout override did not win over env.");
if (effective.groqAsrModel !== sample.groqAsr?.defaultModel) throw new Error("Groq model override did not win over env.");
if (maskSecret(sample.homeQwen.apiKey) === sample.homeQwen.apiKey) throw new Error("maskSecret exposed the full Home Qwen key.");
if (diagnosticsText.includes(sample.homeQwen.apiKey) || diagnosticsText.includes(sample.groqAsr!.apiKey!)) throw new Error("diagnostics exposed a full API key.");

const invalidErrors = validateUserSettingsOverrides({ homeQwen: { baseUrl: "not a url", model: "qwen" } });
if (!invalidErrors.some((message) => message.includes("valid URL"))) throw new Error("invalid URL was not rejected.");

console.log(JSON.stringify({
  ok: true,
  overridePrecedence: "passed",
  secretsMasked: "passed",
  invalidUrlRejected: "passed",
  resolved: {
    homeQwenBaseUrl: effective.homeLlamaBaseUrl,
    homeQwenModel: effective.homeLlamaModel,
    groqModel: effective.groqAsrModel,
    audioChunkSeconds: effective.audioChunkSeconds,
  },
}, null, 2));

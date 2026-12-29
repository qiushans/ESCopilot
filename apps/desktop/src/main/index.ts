import { app, BrowserWindow, dialog, globalShortcut, ipcMain, shell, safeStorage } from "electron";
import { memoryCredential, readProtectedSettings, saveProtectedSettings } from "./privacy";
import type { OpenDialogOptions } from "electron";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import dotenv from "dotenv";
import { CopilotService } from "./copilot";
import { checkGroqConnection } from "./providerSetup";
import { buildASRPrompt, createASRRouterFromEnv, transcriptToSegments, type ASRLanguage } from "@escopilot/asr-router";
import {
  MemoryStore,
  AsrBudget,
  buildReadableAllSessionsData,
  exportAllSessionsReadable,
  exportCurrentSessionReadable,
  exportDecodedCsvSet,
  exportLiveTimelineCsvReadable,
  type ReadableExportFormat,
} from "@escopilot/memory";
import { extractFallbackKeyTermsFromTranscript, ModelRouter, normalizeZhTranslation, settingsFromEnv, type ModelRouterDiagnostics } from "@escopilot/model-router";
import {
  applySettingsOverridesToEnv,
  enqueueLiveChunk as planLiveChunkEnqueue,
  isSilentChunk,
  meetingSummaryHasContent,
  mergeSettingsOverrides,
  publicSettingsOverrides,
  normalizeMeetingSummaryResponse,
  removeRepeatedPrefix as removeTranscriptPrefix,
  renderAllSessionsHtml,
  renderAllSessionsMarkdown,
  renderAllSessionsText,
  redactReasoningError,
  cloudFallbackForbidden,
  assertAudioPolicy,
  needsChineseTranslation,
  type ReasoningSettings,
  type ReasoningAction,
  type CopilotSnapshot,
  resolveRuntimePaths,
  settingsDiagnostics,
  shouldRetryASRError,
  validateUserSettingsOverrides,
  type ASRProviderId,
  type ESCopilotMode,
  type LLMProviderId,
  type ModelTaskResponse,
  type MeetingSummaryResult,
  type SessionRecord,
  type SessionSummaryRecord,
  type Speaker,
  type SummaryHistoryItem,
  type SummaryLanguage,
  type TaskRequest,
  type TranscriptSegment,
  type UserSettingsOverrides,
} from "@escopilot/shared";

let mainWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let copilot: CopilotService;
const registeredCopilotHotkeys: string[] = [];
let memory: MemoryStore;
let modelRouter: ModelRouter;
let translationRouter: ModelRouter;
let asrRouter: ReturnType<typeof createASRRouterFromEnv>;
let budgetDb: AsrBudget | undefined;
function asrBudget() {
  if (!budgetDb) {
    const dir = path.join(app.getPath("appData"), "ESCopilot");
    mkdirSync(dir, { recursive: true });
    budgetDb = new AsrBudget(path.join(dir, "openai-asr-budget.sqlite"));
  }
  return budgetDb;
}
const meteredBudget = { used: () => asrBudget().used(), reserve: (ms: number) => asrBudget().reserve(ms) };
let userSettingsOverrides: UserSettingsOverrides = {};
let currentMemoryDbPath = "";
let envPath = "";
let createdStarterEnv = false;
const lastErrors: string[] = [];
const runtimePathWarnings: string[] = [];
const pathAvailabilityCache = new Map<string, boolean>();
let lastExportStatus = "none";
let lastExportPath = "";
let lastExportError = "";

type LiveAudioSource = "system" | "mic";
type LiveAudioStatus = "idle" | "starting" | "capturing" | "chunking" | "transcribing" | "analyzing" | "stopping" | "error";
type AudioSidecarEvent =
  | { type: "ready"; version: string }
  | { type: "device-list"; devices: Array<{ id: string; name: string; kind: LiveAudioSource }> }
  | { type: "level"; source: LiveAudioSource; rms: number; peak: number }
  | { type: "chunk"; source: LiveAudioSource; path: string; startMs: number; endMs: number; durationMs: number; rms: number; final?: boolean; peak?: number; sampleCount?: number; fileSize?: number; wavHeaderValid?: boolean; actualFormat?: unknown }
  | { type: "error"; message: string; details?: string }
  | { type: "stopped"; reason: string }
  | { type: string; [key: string]: unknown };

type LivePipelineEventName =
  | import("@escopilot/shared").ReasoningEventName
  | "capture.started"
  | "capture.stopped"
  | "capture.start_ignored_already_running"
  | "capture.restart_requested"
  | "capture.restart_suppressed"
  | "sidecar.ready"
  | "chunk.timer_tick"
  | "chunk.write_started"
  | "chunk.write_completed"
  | "chunk.final_flush"
  | "chunk.empty_buffer"
  | "sidecar.chunk"
  | "asr.queued"
  | "asr.started"
  | "asr.file_exists_before_start"
  | "asr.file_missing_before_start"
  | "asr.empty"
  | "asr.completed"
  | "asr.failed"
  | "transcript.inserted"
  | "transcript.live_inserted"
  | "transcript.ui_updated"
  | "transcript.deduped"
  | "translation.queued"
  | "translation.started"
  | "translation.completed"
  | "translation.failed"
  | "analysis.queued"
  | "analysis.buffer_updated"
  | "analysis.started"
  | "analysis.completed"
  | "analysis.failed"
  | "session.end_requested"
  | "session.capture_stop_requested"
  | "session.waiting_for_asr_queue"
  | "session.asr_queue_drained"
  | "session.waiting_for_analysis"
  | "session.transcript_loaded"
  | "session.summary_generation_started"
  | "session.summary_generation_completed"
  | "session.summary_generation_failed"
  | "session.end_completed"
  | "session.mode_synced"
  | "session.mode_mismatch"
  | "queue.warning"
  | "chunk.deleted"
  | "chunk.deleted_after_asr"
  | "chunk.kept_debug";

interface LivePipelineEvent {
  type: "pipeline-event";
  name: LivePipelineEventName;
  timestamp: string;
  source?: LiveAudioSource;
  path?: string;
  queueLength?: number;
  message: string;
  error?: string;
}

interface LiveAudioStartInput {
  sessionId: string;
  sources: LiveAudioSource[];
  chunkSeconds?: number;
  overlapMs?: number;
  asrProviderId: ASRProviderId;
  language: ASRLanguage;
  autoAnalyze: boolean;
  vadEnabled?: boolean;
}

interface LiveAudioOptions {
  sessionId: string;
  sources: LiveAudioSource[];
  asrProviderId: ASRProviderId;
  language: ASRLanguage;
  autoAnalyze: boolean;
}

let sidecarProcess: ChildProcessWithoutNullStreams | null = null;
let sidecarReady = false;
let sidecarStarting: Promise<void> | null = null;
let pendingDeviceList: { resolve: (devices: Array<{ id: string; name: string; kind: LiveAudioSource }>) => void; reject: (error: Error) => void; timer: NodeJS.Timeout } | null = null;
let liveAudioStatus: LiveAudioStatus = "idle";
let liveAudioOptions: LiveAudioOptions | null = null;
let preparingCapture: { sessionId: string } | undefined;
let sidecarCaptureRunning = false;
let stopRequested = false;
let liveChunkQueue: Array<Extract<AudioSidecarEvent, { type: "chunk" }>> = [];
let asrProcessing = false;
let activeAsrChunk: Extract<AudioSidecarEvent, { type: "chunk" }> | null = null;
let analysisTimer: NodeJS.Timeout | null = null;
let analysisRunning = false;
let pendingAnalysis = false;
let liveAnalysisStatus: "idle" | "queued" | "running" | "pending" | "error" = "idle";
let liveChunkCount = 0;
let lastChunkInfo: { source: LiveAudioSource; durationMs: number; rms: number; startMs: number; endMs: number; path?: string; fileSize?: number; count: number } | undefined;
let lastTranscriptSource: string | undefined;
let lastResultSource: ModelTaskResponse["resultSource"] | undefined;
let lastErrorMessage: string | undefined;
let lastAsrStatus = "idle";
let lastAsrTextPreview = "";
let lastAsrProviderModel = "";
let lastAsrAt: string | undefined;
let lastAsrError: string | undefined;
let lastAnalysisAt: string | undefined;
let lastAnalysisError: string | undefined;
let pendingLiveTranscriptText = "";
let pendingLiveTranscriptStartedAtMs = 0;
let analysisStartedBufferText = "";
let translationQueue: Array<{ sessionId: string; mode: ESCopilotMode; rollingSummaryZh?: string; segments: TranscriptSegment[] }> = [];
let translationProcessing = false;
const livePipelineEvents: LivePipelineEvent[] = [];
const previousLiveTranscriptBySourceSpeaker = new Map<string, string>();
const MIN_LIVE_ANALYSIS_LATEST_WORDS = 8;
const MIN_LIVE_ANALYSIS_ACCUMULATED_WORDS = 20;
const LIVE_ANALYSIS_MAX_WAIT_MS = 20000;

app.setName("ESCopilot");
// Preserve the original profile across display name changes. Respect isolated test profiles.
if (app.isPackaged && !app.commandLine.hasSwitch("user-data-dir")) {
  const profile = path.join(app.getPath("appData"), "ESCopilot");
  mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
}

function repoRootDir(): string {
  let current = path.resolve(process.cwd());
  while (true) {
    if (existsSync(path.join(current, "pnpm-workspace.yaml"))) return current;
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(process.cwd());
    current = parent;
  }
}

function resolveEnvPath(): string {
  const explicit = process.env.ESCOPILOT_ENV_PATH ? path.resolve(process.env.ESCOPILOT_ENV_PATH) : undefined;
  if (explicit) return explicit;

  const cwdEnv = path.resolve(process.cwd(), ".env");
  if (existsSync(cwdEnv)) return cwdEnv;

  const exeEnv = path.join(path.dirname(process.execPath), ".env");
  if (existsSync(exeEnv)) return exeEnv;

  if (app.isReady()) {
    const userDataEnv = path.join(app.getPath("userData"), ".env");
    if (existsSync(userDataEnv) || app.isPackaged) return userDataEnv;
  }

  if (!app.isPackaged) {
    return path.join(repoRootDir(), ".env");
  }

  return cwdEnv;
}

function loadRuntimeEnv(): void {
  envPath = resolveEnvPath();
  if (app.isPackaged && !existsSync(envPath)) {
    createStarterEnv(envPath);
    createdStarterEnv = true;
  }
  dotenv.config({ path: envPath });
  console.log("[ESCopilot] config", {
    envPath,
    configMissing: createdStarterEnv,
    HOME_LLAMA_API_KEY_EXISTS: Boolean(process.env.HOME_LLAMA_API_KEY),
    GROQ_API_KEY_EXISTS: Boolean(process.env.GROQ_API_KEY),
    ESCOPILOT_ENABLE_MOCK: process.env.ESCOPILOT_ENABLE_MOCK === "true",
  });
}

function createStarterEnv(filePath: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, [
    "# ESCopilot packaged app config",
    "# Fill these in or use Settings & Diagnostics inside the app.",
    "HOME_LLAMA_BASE_URL=http://127.0.0.1:8080/v1",
    "HOME_LLAMA_API_KEY=",
    "HOME_LLAMA_MODEL=qwen36-q4km",
    "HOME_LLAMA_TIMEOUT_MS=20000",
    "GROQ_API_KEY=",
    "OPENAI_API_KEY=",
    "GROQ_ASR_MODEL=whisper-large-v3-turbo",
    "GROQ_ASR_TIMEOUT_MS=30000",
    "ESCOPILOT_REASONING_PROVIDER=codex-app-server",
    "ESCOPILOT_CODEX_MODEL=gpt-6.1-sol",
    "ESCOPILOT_CODEX_REASONING_EFFORT=medium",
    "ESCOPILOT_DEFAULT_MODE=general",
    "ESCOPILOT_SAVE_AUDIO_DEBUG=false",
    "ESCOPILOT_AUDIO_CHUNK_SECONDS=8",
    "ESCOPILOT_AUDIO_OVERLAP_MS=500",
    "ESCOPILOT_AUDIO_VAD_ENABLED=false",
    "ESCOPILOT_AUDIO_FORCE_CHUNK=true",
    "ESCOPILOT_LOCAL_ASR_ENABLED=false",
    "LOCAL_ASR_BASE_URL=http://127.0.0.1:18765",
    "LOCAL_ASR_MODEL=qwen3-asr-1.7b",
    "",
  ].join("\n"), "utf8");
}

function runtimePaths() {
  const paths = resolveRuntimePaths({
    repoRoot: repoRootDir(),
    userDataDir: app.isReady() ? app.getPath("userData") : undefined,
    packaged: app.isPackaged,
    env: process.env,
    pathAvailable: app.isPackaged ? canUseRuntimeDirectory : undefined,
  });
  for (const warning of paths.warnings ?? []) {
    if (!runtimePathWarnings.includes(warning)) {
      runtimePathWarnings.push(warning);
      recordError(warning);
      logMain("runtime-path-warning", { warning });
    }
  }
  return paths;
}

function applyPackagedPathDefaults(): void {
  if (!app.isPackaged) return;
  const paths = runtimePaths();
  process.env.ESCOPILOT_STORAGE_DIR = paths.storageDir;
  process.env.ESCOPILOT_AUDIO_TEMP_DIR = paths.audioTempDir;
  process.env.ESCOPILOT_EXPORT_DIR = paths.exportDir;
  process.env.ESCOPILOT_LOG_DIR = paths.logsDir;
  process.env.ESCOPILOT_SETTINGS_PATH ||= paths.settingsPath;
}

function storageDir(): string {
  return resolveConfiguredPath(settingsFromEnv().storageDir);
}

function ensureRuntimeDirectories(): void {
  const paths = runtimePaths();
  for (const dir of [paths.storageDir, paths.exportDir, paths.logsDir, paths.audioTempDir, path.dirname(paths.settingsPath)]) {
    mkdirSync(dir, { recursive: true });
  }
}

function canUseRuntimeDirectory(dir: string): boolean {
  const resolved = path.resolve(dir);
  const cached = pathAvailabilityCache.get(resolved);
  if (cached !== undefined) return cached;
  try {
    mkdirSync(resolved, { recursive: true });
    const probe = path.join(resolved, `.escopilot-write-test-${Date.now()}.tmp`);
    writeFileSync(probe, "ok", "utf8");
    unlinkSync(probe);
    pathAvailabilityCache.set(resolved, true);
    return true;
  } catch {
    pathAvailabilityCache.set(resolved, false);
    return false;
  }
}

function initServices(): void {
  loadRuntimeEnv();
  applyPackagedPathDefaults();
  ensureRuntimeDirectories();
  userSettingsOverrides = loadUserSettingsOverrides();
  applySettingsOverridesToEnv(userSettingsOverrides, process.env);
  if (app.isPackaged) applyPackagedPathDefaults();
  ensureRuntimeDirectories();
  currentMemoryDbPath = path.join(storageDir(), "escopilot.db");
  const key = memoryCredential(safeStorage, currentMemoryDbPath, process.env.ESCOPILOT_MEMORY_KEY);
  memory = new MemoryStore({ dbPath: currentMemoryDbPath, encryptionSecret: key.secret });
  memory.assertCanDecrypt();
  key.persist?.();
  const settings = settingsFromEnv();
  settings.reasoning = { ...settings.reasoning!, ...userSettingsOverrides.reasoning };
  asrRouter = createASRRouterFromEnv(settings, meteredBudget);
  copilot = new CopilotService(memory, userSettingsOverrides.reasoning ?? {}, {
    changed: snapshot => {
      broadcastCopilot(snapshot);
      const session = snapshot.sessionId ? memory.getSession(snapshot.sessionId) : undefined;
      if (session && copilot?.effectiveProvider(session) === "codex-app-server") {
        liveAnalysisStatus = snapshot.status === "offline" ? "error" : snapshot.status === "running" || snapshot.status === "pending" ? snapshot.status : "idle";
        lastAnalysisError = snapshot.error;
        broadcastAudioEvent({ type: "analysis-status", sessionId: session.id, analysisStatus: liveAnalysisStatus, lastAnalysisAt });
      }
    },
    event: (name, details) => recordLivePipelineEvent(name, { message: JSON.stringify(details) }),
    result: (sessionId, result, recentTranscript) => {
      const session = memory.getSession(sessionId);
      if (!session) return;
      const output: ModelTaskResponse = enrichKeyTermsForOutput({
        summary_zh: result.output.summary_zh, key_points_zh: result.output.confirmed_facts.slice(0, 3),
        risk_level: result.output.status === "important" ? "high" : result.output.status === "caution" ? "medium" : "low",
        risk_notes_zh: result.output.risks.join("\n"), key_terms: result.output.key_terms ?? [],
        reply_options: result.output.reply_options ?? [],
        providerId: "codex-app-server", resultSource: "provider",
      }, recentTranscript);
      const summaryHistoryItem = saveLiveSummaryHistoryItem({ sessionId, mode: session.mode, taskType: "realtime_summary", provider: "codex-app-server", recentTranscript }, output);
      lastAnalysisAt = result.createdAt;
      lastAnalysisError = undefined;
      lastResultSource = "provider";
      broadcastAudioEvent({ type: "analysis", sessionId, output, summaryHistoryItem });
    },
  });
  settings.reasoning = copilot.getSettings();
  modelRouter = new ModelRouter(settings, copilot.getProvider());
  translationRouter = new ModelRouter(settings);
  logEvent("app_start", {
    envPath,
    homeBaseUrl: settings.homeLlamaBaseUrl,
    homeModel: settings.homeLlamaModel,
    homeApiKeyExists: Boolean(settings.homeLlamaApiKey),
    groqApiKeyExists: Boolean(settings.groqApiKey),
    mockEnabled: settings.mockEnabled,
    localAsrEnabled: settings.localAsrEnabled,
  });
}

function loadUserSettingsOverrides(): UserSettingsOverrides {
  return readProtectedSettings(safeStorage, runtimePaths().settingsPath);
}

function saveUserSettingsOverrides(next: UserSettingsOverrides): void {
  const errors = validateUserSettingsOverrides(next);
  if (errors.length) throw new Error(errors.join(" "));
  const filePath = runtimePaths().settingsPath;
  mkdirSync(path.dirname(filePath), { recursive: true });
  saveProtectedSettings(safeStorage, filePath, next);
  userSettingsOverrides = next;
  applySettingsOverridesToEnv(userSettingsOverrides, process.env);
  refreshRoutersFromSettings();
}

function refreshRoutersFromSettings(): void {
  if (app.isPackaged) applyPackagedPathDefaults();
  ensureRuntimeDirectories();
  const settings = settingsFromEnv();
  settings.reasoning = copilot.getSettings();
  modelRouter.refresh(settings, copilot.getProvider());
  translationRouter.refresh(settings);
  asrRouter = createASRRouterFromEnv(settings, meteredBudget);
  copilot.setAsrConfigured(Boolean(settings.groqApiKey || process.env.OPENAI_API_KEY || settings.localAsrEnabled));
  const nextDbPath = path.join(storageDir(), "escopilot.db");
  if (nextDbPath !== currentMemoryDbPath) {
    if (sidecarCaptureRunning || asrProcessing) throw new Error("Stop capture before changing the storage directory.");
    void copilot?.dispose();
    memory?.close();
    // Reinitialize services so every session service uses the new store.
    initServices();
  }
}

function getSettingsSnapshot() {
  const settings = settingsFromEnv();
  const paths = runtimePaths();
  let openAiReservedUsd: number | undefined;
  if (process.env.OPENAI_API_KEY?.trim()) {
    try { openAiReservedUsd = meteredBudget.used(); } catch { /* Uploads remain blocked if the ledger is unavailable. */ }
  }
  return {
    source: {
      envPath,
      settingsPath: paths.settingsPath,
      configSource: existsSync(paths.settingsPath) ? "settings + .env" : ".env",
      packaged: app.isPackaged,
      dataDir: paths.dataDir,
      logsDir: paths.logsDir,
      storageDir: resolveConfiguredPath(settings.storageDir),
      exportDir: resolveConfiguredPath(settings.exportDir),
      audioTempDir: resolveConfiguredPath(settings.audioTempDir),
      configWarning: [
        createdStarterEnv && !settings.groqApiKey && !settings.homeLlamaApiKey ? `No packaged .env was found, so a starter config was created at ${envPath}. Add Home Qwen and Groq settings before real use.` : "",
        runtimePathWarnings.length ? "Configured export/storage path was unavailable; using default app data path." : "",
      ].filter(Boolean).join(" "),
    },
    overrides: publicSettingsOverrides(userSettingsOverrides),
    diagnostics: {
      ...settingsDiagnostics(settings),
      openAiAudioConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
      openAiReservedUsd,
      model: modelRouter?.getDiagnostics() ?? emptyModelDiagnostics(),
      runtime: exportRuntimeDiagnostics(),
    },
  };
}

function exportRuntimeDiagnostics() {
  const paths = runtimePaths();
  const dbPath = currentMemoryDbPath || path.join(resolveConfiguredPath(settingsFromEnv().storageDir), "escopilot.db");
  return {
    storageDir: resolveConfiguredPath(settingsFromEnv().storageDir),
    storageDirExists: existsSync(resolveConfiguredPath(settingsFromEnv().storageDir)),
    exportDir: resolveConfiguredPath(settingsFromEnv().exportDir),
    exportDirExists: existsSync(resolveConfiguredPath(settingsFromEnv().exportDir)),
    logsDir: paths.logsDir,
    logsDirExists: existsSync(paths.logsDir),
    audioTempDir: resolveConfiguredPath(settingsFromEnv().audioTempDir),
    audioTempDirExists: existsSync(resolveConfiguredPath(settingsFromEnv().audioTempDir)),
    databasePath: dbPath,
    databaseExists: existsSync(dbPath),
    walExists: existsSync(`${dbPath}-wal`),
    shmExists: existsSync(`${dbPath}-shm`),
    memoryKeyExists: Boolean(process.env.ESCOPILOT_MEMORY_KEY?.trim() || existsSync(currentMemoryDbPath + ".key")),
    pathWarnings: runtimePathWarnings.slice(-5),
    lastExportStatus,
    lastExportPath,
    lastExportError,
  };
}

function isEmergencyExportMode(): boolean {
  return process.argv.includes("--emergency-export");
}

async function runPackagedEmergencyExportCli(): Promise<void> {
  const logPath = path.join(path.dirname(process.execPath), "logs", "emergency-export.log");
  const log = (message: string): void => {
    console.log(message);
    try {
      mkdirSync(path.dirname(logPath), { recursive: true });
      appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`, "utf8");
    } catch {
    }
  };

  log("ESCopilot emergency export started.");
  loadRuntimeEnv();
  applyPackagedPathDefaults();
  ensureRuntimeDirectories();
  // Recovery needs the storage override, not access to provider credentials.
  const config = runtimePaths().settingsPath;
  if (existsSync(config)) {
    const saved = JSON.parse(readFileSync(config, "utf8")) as UserSettingsOverrides;
    applySettingsOverridesToEnv({ storageExport: saved.storageExport }, process.env);
    if (app.isPackaged) applyPackagedPathDefaults();
  }

  const sourceDbPath = path.join(storageDir(), "escopilot.db");
  if (!existsSync(sourceDbPath)) {
    throw new Error(`Database not found: ${sourceDbPath}`);
  }
  const key = memoryCredential(safeStorage, sourceDbPath, process.env.ESCOPILOT_MEMORY_KEY, true);

  const outputDir = path.join(app.getPath("desktop"), `ESCopilot_EMERGENCY_EXPORT_${new Date().toISOString().replace(/[:.]/g, "-")}`);
  const backupDbPath = path.join(outputDir, "escopilot.backup.db");
  const decodedCsvDir = path.join(outputDir, "decoded_csv");
  mkdirSync(outputDir, { recursive: true });

  const sourceStore = new MemoryStore({ dbPath: sourceDbPath, encryptionSecret: key.secret });
  try {
    sourceStore.assertCanDecrypt();
    await sourceStore.backupTo(backupDbPath);
  } finally {
    sourceStore.close();
  }

  const exportStore = new MemoryStore({ dbPath: backupDbPath, encryptionSecret: key.secret });
  try {
    exportStore.assertCanDecrypt();
    const data = buildReadableAllSessionsData(exportStore);
    const footer = { exportedAt: new Date().toISOString(), appVersion: app.getVersion(), exportPath: outputDir };
    writeFileSync(path.join(outputDir, "ALL_SESSIONS_READABLE.md"), renderAllSessionsMarkdown(data, "zh", footer), "utf8");
    writeFileSync(path.join(outputDir, "ALL_SESSIONS_READABLE.html"), renderAllSessionsHtml(data, "zh", footer), "utf8");
    writeFileSync(path.join(outputDir, "ALL_SESSIONS_READABLE.txt"), renderAllSessionsText(data, "zh", footer), "utf8");
    exportDecodedCsvSet({ memory: exportStore, exportDir: outputDir, outputDir: decodedCsvDir, language: "zh", appVersion: app.getVersion() });
  } finally {
    exportStore.close();
  }

  log(`Emergency export output: ${outputDir}`);
  log("ESCopilot emergency export completed.");
}

function emptyModelDiagnostics(): ModelRouterDiagnostics {
  return {
    lastModelError: "",
    lastRawParserError: "",
    lastModelTaskType: "",
    lastProviderId: "",
    resultSource: "",
    updatedAt: "",
  };
}

function mainLogPath(): string | undefined {
  if (!app.isReady()) return undefined;
  return path.join(app.getPath("userData"), "logs", "main.log");
}

function logMain(event: string, details: Record<string, unknown> = {}): void {
  const payload = { event, at: new Date().toISOString(), ...details };
  const line = diagnosticLine(payload);
  console.log("[ESCopilot:main]", line);
  if (!app.isPackaged) return;
  try {
    const logPath = mainLogPath();
    if (!logPath) return;
    mkdirSync(path.dirname(logPath), { recursive: true });
    appendFileSync(logPath, `${line}\n`, "utf8");
  } catch {
  }
}

function resolvePreloadPath(): string {
  const candidates: [string, ...string[]] = [
    path.join(__dirname, "../preload/index.mjs"),
    path.join(__dirname, "../../out/preload/index.mjs"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

function resolveRendererIndexPath(): string {
  const candidates: [string, ...string[]] = [
    path.join(__dirname, "../renderer/index.html"),
    path.join(__dirname, "../../dist/renderer/index.html"),
    path.join(app.getAppPath(), "dist", "renderer", "index.html"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

function registerWindowDiagnostics(window: BrowserWindow): void {
  const { webContents } = window;
  webContents.on("did-start-loading", () => logMain("did-start-loading"));
  webContents.on("did-finish-load", () => logMain("did-finish-load", { url: webContents.getURL() }));
  webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    logMain("did-fail-load", { errorCode, errorDescription, validatedURL, isMainFrame });
  });
  webContents.on("dom-ready", () => logMain("dom-ready", { url: webContents.getURL() }));
  webContents.on("render-process-gone", (_event, details) => logMain("render-process-gone", { ...details }));
  window.on("unresponsive", () => logMain("unresponsive"));
  webContents.on("console-message", ({ level, lineNumber }) => {
    logMain("console-message", { level, lineNumber });
  });
}

async function loadRenderer(window: BrowserWindow, preloadPath: string, rendererIndex: string): Promise<void> {
  const isDev = !app.isPackaged && Boolean(process.env.ELECTRON_RENDERER_URL);
  const rendererExists = existsSync(rendererIndex);
  logMain("renderer-load-diagnostics", {
    appIsPackaged: app.isPackaged,
    isDev,
    dirname: __dirname,
    resourcesPath: process.resourcesPath,
    preloadPath,
    preloadExists: existsSync(preloadPath),
    rendererIndexPath: rendererIndex,
    rendererIndexExists: rendererExists,
    logPath: mainLogPath(),
  });

  if (isDev) {
    await window.loadURL(process.env.ELECTRON_RENDERER_URL as string);
    return;
  }

  if (!rendererExists) {
    await loadRendererFallback(window, "Renderer index file does not exist.", rendererIndex);
    return;
  }

  try {
    await window.loadFile(rendererIndex);
  } catch (err) {
    logMain("renderer-load-failed", { rendererIndexPath: rendererIndex, error: formatError(err) });
    await loadRendererFallback(window, formatError(err), rendererIndex);
  }
}

async function loadRendererFallback(window: BrowserWindow, reason: string, rendererIndex: string): Promise<void> {
  const rendererExists = existsSync(rendererIndex);
  const logPath = mainLogPath() ?? "main log path is unavailable";
  logMain("renderer-fallback", { reason, rendererIndexPath: rendererIndex, rendererIndexExists: rendererExists, logPath });
  const html = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>ESCopilot load error</title>",
    "<style>",
    "body{margin:0;background:#0f172a;color:#e5e7eb;font-family:Segoe UI,Arial,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center}",
    "main{max-width:820px;padding:32px;border:1px solid #334155;background:#111827;border-radius:10px}",
    "h1{margin:0 0 16px;font-size:24px}",
    "p{line-height:1.5}",
    "code{display:block;white-space:pre-wrap;word-break:break-all;background:#020617;padding:12px;border-radius:8px;margin:8px 0 16px;color:#bfdbfe}",
    "</style>",
    "</head>",
    "<body>",
    "<main>",
    "<h1>ESCopilot failed to load renderer</h1>",
    `<p>${escapeHtml(reason)}</p>`,
    "<p>Renderer path</p>",
    `<code>${escapeHtml(rendererIndex)}</code>`,
    "<p>Renderer file exists</p>",
    `<code>${rendererExists ? "true" : "false"}</code>`,
    "<p>Main log path</p>",
    `<code>${escapeHtml(logPath)}</code>`,
    "</main>",
    "</body>",
    "</html>",
  ].join("");
  await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      case "'": return "&#39;";
      default: return char;
    }
  });
}

function createWindow(): void {
  const preloadPath = resolvePreloadPath();
  const rendererIndex = resolveRendererIndexPath();
  mainWindow = new BrowserWindow({
    icon: app.isPackaged ? path.join(process.resourcesPath, "icon.ico") : path.join(app.getAppPath(), "build", "icon.ico"),
    width: 1480,
    height: 960,
    minWidth: 1100,
    minHeight: 720,
    title: "E&S Copilot",
    backgroundColor: "#0f172a",
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  registerWindowDiagnostics(mainWindow);
  void loadRenderer(mainWindow, preloadPath, rendererIndex);
}

function broadcastCopilot(snapshot: CopilotSnapshot): void {
  for (const window of [mainWindow, overlayWindow]) {
    if (window && !window.isDestroyed()) window.webContents.send("copilot:event", snapshot);
  }
}

function toggleCopilotOverlay(): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    if (overlayWindow.isVisible()) overlayWindow.hide(); else overlayWindow.showInactive();
    return;
  }
  overlayWindow = new BrowserWindow({
    icon: app.isPackaged ? path.join(process.resourcesPath, "icon.ico") : path.join(app.getAppPath(), "build", "icon.ico"),
    width: 430, height: 570, minWidth: 360, minHeight: 420, title: "E&S Copilot",
    alwaysOnTop: true, skipTaskbar: true, backgroundColor: "#14181d",
    webPreferences: { preload: resolvePreloadPath(), contextIsolation: true, nodeIntegration: false, sandbox: false },
  });
  overlayWindow.setMenu(null);
  overlayWindow.on("close", event => { if (!appQuitting) { event.preventDefault(); overlayWindow?.hide(); } });
  overlayWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  overlayWindow.webContents.on("will-navigate", event => event.preventDefault());
  const url = process.env.ELECTRON_RENDERER_URL;
  const load = !app.isPackaged && url ? overlayWindow.loadURL(`${url}#overlay`) : overlayWindow.loadFile(resolveRendererIndexPath(), { hash: "overlay" });
  void load.catch(() => logEvent("overlay_load_failed", { error: "Overlay could not be loaded." }));
}

function registerCopilotHotkeys(): void {
  for (const accelerator of registeredCopilotHotkeys.splice(0)) globalShortcut.unregister(accelerator);
  copilot.hotkeyErrors = [];
  const hotkeys = copilot.getSettings().hotkeys;
  for (const [action, accelerator] of Object.entries(hotkeys)) {
    if (!accelerator) continue;
    try {
      const registered = globalShortcut.register(accelerator, () => {
        if (action === "overlay") { toggleCopilotOverlay(); return; }
        try { copilot.submit(action as "next" | "deep" | "unanswered" | "summary"); }
        catch (err) { logEvent("reasoning_hotkey_unavailable", { error: formatError(err) }); }
      });
      if (!registered) copilot.hotkeyErrors.push(`${accelerator} is already in use. Choose another shortcut.`);
      else registeredCopilotHotkeys.push(accelerator);
    } catch { copilot.hotkeyErrors.push(`${accelerator} is not a valid global shortcut.`); }
  }
  copilot.emit();
}

let appQuitting = false;

function registerIpc(): void {
  ipcMain.handle("copilot:get", async () => copilot.getSnapshot());
  ipcMain.handle("copilot:activate", async (_event, sessionId: string) => {
    if ((sidecarCaptureRunning || asrProcessing || liveChunkQueue.length) && liveAudioOptions?.sessionId !== sessionId) throw new Error("Stop capture and wait for transcription before switching sessions.");
    copilot.activate(sessionId); return copilot.getSnapshot();
  });
  ipcMain.handle("copilot:query", async (_event, input: { action: Exclude<ReasoningAction, "periodic">; query?: string }) => {
    if (!["next", "deep", "unanswered", "summary", "manual"].includes(input.action)) throw new Error("Invalid reasoning action.");
    return copilot.submit(input.action, input.query);
  });
  ipcMain.handle("copilot:updateSession", async (_event, input: Parameters<CopilotService["updateSession"]>[0]) => {
    if (input.status === "paused" && sidecarCaptureRunning && !stopRequested) {
      stopRequested = true; setLiveAudioStatus("stopping"); sendAudioCommand({ cmd: "stop" });
    }
    return copilot.updateSession(input);
  });
  ipcMain.handle("copilot:settings", async (_event, input: Partial<ReasoningSettings>) => {
    const settings = await copilot.configure(input);
    saveUserSettingsOverrides(mergeSettingsOverrides(userSettingsOverrides, { reasoning: settings }));
    registerCopilotHotkeys(); return copilot.getSnapshot();
  });
  ipcMain.handle("copilot:test", async () => copilot.testConnection());
  ipcMain.handle("copilot:overlay", async () => { toggleCopilotOverlay(); return { visible: overlayWindow?.isVisible() ?? false }; });
  ipcMain.handle("copilot:setup", async () => {
    const authUrl = await copilot.login();
    if (authUrl) await shell.openExternal(authUrl);
    return copilot.getSnapshot();
  });
  ipcMain.handle("health", async () => ({ ok: true, app: "ESCopilot" }));
  ipcMain.handle("providers:list", async () => ({
    providers: modelRouter.listProviders(),
    mockEnabled: settingsFromEnv().mockEnabled,
    localAsrEnabled: settingsFromEnv().localAsrEnabled,
  }));
  ipcMain.handle("providers:health", async () => ({ llm: await modelRouter.health(), asr: await asrRouter.health() }));
  ipcMain.handle("providers:testHomeChat", async () => {
    const now = new Date().toISOString();
    const recentTranscript: TranscriptSegment[] = [{
      id: "home-chat-test",
      sessionId: "provider-test",
      speaker: "remote",
      source: "manual",
      language: "en",
      text: "We need to issue a variation for the additional electrical work. It may affect the completion date and the final invoice.",
      createdAt: now,
    }];
    return modelRouter.run({
      sessionId: "provider-test",
      mode: "builder",
      taskType: "realtime_summary",
      provider: "home-qwen-llamacpp",
      allowCloudFallback: false,
      allowThinking: false,
      meetingGoalZh: "Test the Home Qwen provider with a manual construction transcript.",
      recentTranscript,
    });
  });

  ipcMain.handle("audio:chooseFile", async () => {
    const options: OpenDialogOptions = {
      title: "Choose audio file",
      properties: ["openFile"],
      filters: [
        { name: "Audio", extensions: ["wav", "m4a", "mp3", "webm", "mp4"] },
        { name: "All Files", extensions: ["*"] },
      ],
    };
    const result = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return undefined;
    return { path: result.filePaths[0], name: path.basename(result.filePaths[0]) };
  });

  ipcMain.handle("audio:listDevices", async () => {
    await ensureAudioSidecar();
    return requestAudioDevices();
  });

  ipcMain.handle("audio:startCapture", async (_event, input: LiveAudioStartInput) => {
    const session = memory.getSession(input.sessionId);
    if (!session) throw new Error(`Session not found: ${input.sessionId}`);
    if (session.status === "ended") throw new Error("Create a new session before starting capture.");
    if (session.mode === "court-safe") throw new Error("Court Safe Mode does not allow live audio capture.");
    const sources = input.sources.filter((source) => source === "system" || source === "mic");
    if (liveAudioStatus === "analyzing" && !analysisRunning && !sidecarCaptureRunning && !asrProcessing && currentAsrQueueLength() === 0) {
      liveAnalysisStatus = "idle";
      setLiveAudioStatus("idle");
    }
    if (preparingCapture || sidecarCaptureRunning || stopRequested || asrProcessing || currentAsrQueueLength() > 0 || analysisRunning || ["starting", "capturing", "chunking", "transcribing", "stopping"].includes(liveAudioStatus)) {
      const currentSources = liveAudioOptions?.sources ?? [];
      const sourceChanged = sourcesKey(currentSources) !== sourcesKey(sources);
      if (sourceChanged) {
        recordLivePipelineEvent("capture.restart_requested", {
          queueLength: currentAsrQueueLength(),
          message: `Capture source change requested while running (${currentSources.join("+")} -> ${sources.join("+")}).`,
        });
        recordLivePipelineEvent("capture.restart_suppressed", {
          queueLength: currentAsrQueueLength(),
          message: "Automatic restart is suppressed; stop capture before changing active sources.",
        });
      }
      recordLivePipelineEvent("capture.start_ignored_already_running", { queueLength: currentAsrQueueLength(), message: "Start ignored because live capture is already active." });
      return getLiveAudioStatus();
    }
    if (!sources.length) throw new Error("Select at least one audio source.");
    assertAudioPolicy(session.mode, input.asrProviderId, session.asrCloudConfirmedAt);
    const attempt = { sessionId: session.id };
    preparingCapture = attempt;
    setLiveAudioStatus("starting");
    try {
      const health = input.asrProviderId.startsWith("groq-")
        ? await checkGroqConnection(settingsFromEnv().groqApiKey)
        : await asrRouter.healthOf(input.asrProviderId);
      if (preparingCapture !== attempt) return getLiveAudioStatus();
      if (!health?.ok) throw new Error(health?.message || "ASR provider is unavailable.");
      await ensureAudioSidecar();
      if (preparingCapture !== attempt) return getLiveAudioStatus();
      const latest = memory.getSession(session.id);
      if (!latest || latest.status === "ended" || latest.mode !== session.mode || copilot.getSnapshot().sessionId !== session.id) {
        throw new Error("The meeting changed before recording started.");
      }
      assertAudioPolicy(latest.mode, input.asrProviderId, latest.asrCloudConfirmedAt);
    } catch (error) {
      if (preparingCapture !== attempt) return getLiveAudioStatus();
      setLiveAudioStatus("idle");
      throw error;
    } finally {
      if (preparingCapture === attempt) preparingCapture = undefined;
    }
    const settings = settingsFromEnv();
    const outputDir = resolveConfiguredPath(settings.audioTempDir);
    mkdirSync(outputDir, { recursive: true });
    liveAudioOptions = {
      sessionId: input.sessionId,
      sources,
      asrProviderId: input.asrProviderId,
      language: input.language,
      autoAnalyze: input.autoAnalyze,
    };
    sidecarCaptureRunning = false;
    stopRequested = false;
    liveChunkQueue = [];
    activeAsrChunk = null;
    pendingLiveTranscriptText = "";
    pendingLiveTranscriptStartedAtMs = 0;
    analysisStartedBufferText = "";
    lastAsrStatus = "idle";
    lastAsrTextPreview = "";
    lastAsrProviderModel = "";
    lastAsrAt = undefined;
    lastAsrError = undefined;
    lastErrorMessage = undefined;
    lastAnalysisError = undefined;
    liveChunkCount = 0;
    lastChunkInfo = undefined;
    previousLiveTranscriptBySourceSpeaker.clear();
    setLiveAudioStatus("starting");
    sendAudioCommand({
      cmd: "start",
      sessionId: input.sessionId,
      sources,
      chunkSeconds: input.chunkSeconds ?? settings.audioChunkSeconds,
      overlapMs: input.overlapMs ?? settings.audioOverlapMs,
      sampleRate: 16000,
      channels: 1,
      outputDir,
      vadEnabled: input.vadEnabled ?? settings.audioVadEnabled,
      vadRmsThreshold: settings.audioVadRmsThreshold,
      forceChunk: settings.audioForceChunk,
    });
    sidecarCaptureRunning = true;
    logEvent("capture_start", { sessionId: input.sessionId, sources, asrProviderId: input.asrProviderId, chunkSeconds: input.chunkSeconds ?? settings.audioChunkSeconds });
    recordLivePipelineEvent("capture.started", { queueLength: currentAsrQueueLength(), message: `Capture started for ${sources.join("+")}.` });
    setLiveAudioStatus("capturing");
    return getLiveAudioStatus();
  });

  ipcMain.handle("audio:stopCapture", async () => {
    if (preparingCapture) {
      preparingCapture = undefined;
      setLiveAudioStatus("idle");
      return getLiveAudioStatus();
    }
    if ((!liveAudioOptions && liveAudioStatus === "idle") || stopRequested) return getLiveAudioStatus();
    stopRequested = true;
    setLiveAudioStatus("stopping");
    sendAudioCommand({ cmd: "stop" });
    logEvent("capture_stop", { reason: "user" });
    recordLivePipelineEvent("capture.stopped", { queueLength: currentAsrQueueLength(), message: "Capture stop requested by user." });
    return getLiveAudioStatus();
  });

  ipcMain.handle("audio:getStatus", async () => getLiveAudioStatus());
  ipcMain.handle("audio:getPipelineEvents", async () => livePipelineEvents);
  ipcMain.handle("audio:ackTranscriptUiUpdated", async (_event, input: { segmentIds?: string[]; queueLength?: number }) => {
    recordLivePipelineEvent("transcript.ui_updated", {
      queueLength: input.queueLength ?? currentAsrQueueLength(),
      message: `Renderer appended ${input.segmentIds?.length ?? 0} live transcript segment(s).`,
    });
    return { ok: true };
  });

  ipcMain.handle("settings:get", async () => getSettingsSnapshot());
  ipcMain.handle("settings:testGroq", async () => {
    const result = await checkGroqConnection(settingsFromEnv().groqApiKey);
    logEvent("groq_connection_checked", { ...result });
    if (!result.ok) recordError(result.message);
    return result;
  });
  ipcMain.handle("settings:save", async (_event, input: UserSettingsOverrides) => {
    const next = mergeSettingsOverrides(userSettingsOverrides, input);
    saveUserSettingsOverrides(next);
    logEvent("settings_saved", { settingsPath: runtimePaths().settingsPath });
    return getSettingsSnapshot();
  });
  ipcMain.handle("settings:openDataFolder", async () => shell.openPath(runtimePaths().dataDir));
  ipcMain.handle("settings:openLogsFolder", async () => {
    const logs = runtimePaths().logsDir;
    mkdirSync(logs, { recursive: true });
    return shell.openPath(logs);
  });
  ipcMain.handle("settings:openExportFolder", async () => {
    const exportDir = resolveConfiguredPath(settingsFromEnv().exportDir);
    mkdirSync(exportDir, { recursive: true });
    return shell.openPath(exportDir);
  });

  ipcMain.handle("diagnostics:summary", async (_event, input: { mode: ESCopilotMode; captureStatus: string; asrProvider: ASRProviderId; llmProvider: string }) => {
    return buildDiagnosticSummary(input);
  });
  ipcMain.handle("diagnostics:readiness", async (_event, input: { mode: ESCopilotMode; asrProvider: ASRProviderId; llmProvider: string }) => {
    return runMeetingReadinessCheck(input);
  });

  ipcMain.handle("session:create", async (_event, input: { mode: ESCopilotMode; title?: string; meetingGoalZh?: string }) => {
    if (sidecarCaptureRunning || asrProcessing || liveChunkQueue.length) throw new Error("Pause capture and wait for transcription before starting another session.");
    const session = memory.createSession({ ...input, localAsrEnabled: settingsFromEnv().localAsrEnabled });
    const updated = memory.updateSessionDetails(session.id, { llmProvider: cloudFallbackForbidden(session.mode) ? "home-qwen-llamacpp" : copilot.getSettings().provider });
    copilot.activate(session.id);
    return updated;
  });

  ipcMain.handle("session:updateMode", async (_event, input: { sessionId: string; mode: ESCopilotMode; title?: string; meetingGoalZh?: string }) => {
    const existing = memory.getSession(input.sessionId);
    if (!existing) throw new Error(`Session not found: ${input.sessionId}`);
    if (existing.mode !== input.mode) {
      recordLivePipelineEvent("session.mode_mismatch", {
        message: `Session context mismatch detected (${existing.mode} -> ${input.mode}); syncing session metadata.`,
      });
    }
    const updated = memory.updateSessionMode({ ...input, localAsrEnabled: settingsFromEnv().localAsrEnabled });
    if (!updated) throw new Error(`Session not found after mode update: ${input.sessionId}`);
    if (cloudFallbackForbidden(updated.mode) && existing.mode !== updated.mode) {
      memory.updateSessionDetails(updated.id, { llmProvider: "home-qwen-llamacpp", reasoningCloudConfirmedAt: undefined });
    } else if (!cloudFallbackForbidden(updated.mode)) {
      memory.updateSessionDetails(updated.id, { llmProvider: existing.llmProvider === "omniroute" ? "codex-app-server" : existing.llmProvider });
    }
    if (copilot.getSnapshot().sessionId === updated.id) copilot.updateSession({});
    recordLivePipelineEvent("session.mode_synced", {
      message: `Session context is now ${updated.mode}.`,
    });
    return memory.getSession(updated.id);
  });

  ipcMain.handle("session:list", async () => memory.listSessions());
  ipcMain.handle("session:managementList", async () => getSessionManagementSnapshot());

  ipcMain.handle("session:get", async (_event, sessionId: string) => {
    const session = memory.getSession(sessionId);
    if (!session) return undefined;
    return {
      session,
      recentTranscript: memory.getTranscript(sessionId, 5000),
      relevantMemory: memory.getRelevantMemory(sessionId, 12),
      sessionSummary: memory.getSessionSummary(sessionId),
      summaryHistory: memory.getLiveSummaryItems(sessionId, 200),
    };
  });
  ipcMain.handle("session:delete", async (_event, sessionId: string) => {
    deleteSessionData(sessionId);
    return getSessionManagementSnapshot();
  });
  ipcMain.handle("session:deleteAll", async () => {
    memory.deleteAllSessions();
    clearAudioTempDirectories();
    logEvent("sessions_deleted_all");
    return getSessionManagementSnapshot();
  });
  ipcMain.handle("session:exportFull", async (_event, sessionId: string) => exportFullSession(sessionId));

  ipcMain.handle("session:confirmGroqAsr", async (_event, sessionId: string) => {
    return memory.confirmGroqAsrForSession(sessionId);
  });

  ipcMain.handle("transcript:addManual", async (_event, input: { sessionId: string; speaker: Speaker; language: "en" | "zh" | "mixed" | "unknown"; text: string }) => {
    const session = memory.getSession(input.sessionId);
    if (!session) throw new Error(`Session not found: ${input.sessionId}`);
    const segment = memory.addTranscript({ ...input, source: "manual" });
    copilot.ingest(session.id, [segment]);
    enqueueSegmentTranslation(session, [segment]);
    return segment;
  });

  ipcMain.handle("transcript:retryTranslation", async (_event, input: { sessionId: string; segmentId: string }) => {
    const session = memory.getSession(input.sessionId);
    if (!session) throw new Error(`Session not found: ${input.sessionId}`);
    const segment = memory.getTranscript(input.sessionId, 5000).find((item) => item.id === input.segmentId);
    if (!segment) throw new Error(`Transcript segment not found: ${input.segmentId}`);
    enqueueSegmentTranslation(session, [segment]);
    return { ok: true };
  });

  ipcMain.handle("asr:transcribeFile", async (_event, input: {
    sessionId: string;
    filePath: string;
    providerId: ASRProviderId;
    language: ASRLanguage;
    speaker: Speaker;
  }) => {
    const session = memory.getSession(input.sessionId);
    if (!session) throw new Error(`Session not found: ${input.sessionId}`);
    assertAudioPolicy(session.mode, input.providerId, session.asrCloudConfirmedAt);
    const relevantMemory = memory.getRelevantMemory(input.sessionId, 12);
    const chunk = {
      sessionId: input.sessionId,
      speaker: input.speaker,
      source: "imported" as const,
      mimeType: mimeTypeForPath(input.filePath),
      fileName: path.basename(input.filePath),
      data: readFileSync(input.filePath),
      language: input.language,
      prompt: buildASRPrompt({ mode: session.mode, meetingGoalZh: session.meetingGoalZh, glossary: relevantMemory }),
    };
    const transcript = await asrRouter.transcribe(input.providerId, chunk);
    if (!transcript.text.trim()) throw new Error("ASR returned empty transcript text");
    const segments = transcriptToSegments(transcript, chunk);
    if (!segments.length) throw new Error("ASR returned no transcript segments");
    const storedSegments = segments.map((segment) => memory.addTranscript(segment));
    copilot.ingest(session.id, storedSegments, false);
    enqueueSegmentTranslation(session, storedSegments);
    return {
      providerId: transcript.providerId,
      model: transcript.model,
      language: transcript.language,
      segments: storedSegments,
    };
  });

  ipcMain.handle("model:runTask", async (_event, request: TaskRequest) => {
    const session = memory.getSession(request.sessionId);
    if (!session) throw new Error("Session not found.");
    request.mode = session.mode;
    request.meetingGoalZh = session.meetingGoalZh;
    if (!request.provider || request.provider === "auto") request.provider = copilot.effectiveProvider(session);
    if ((request.provider === "omniroute" || request.provider === "codex-app-server") && cloudFallbackForbidden(session.mode) && !session.reasoningCloudConfirmedAt) throw new Error("Confirm Codex reasoning for this sensitive session first.");
    return runModelTaskAndStoreActions(request);
  });

  ipcMain.handle("writing:suggest", async (_event, input: { sessionId: string; text: string; provider: LLMProviderId }) => {
    const session = memory.getSession(input.sessionId);
    if (!session) throw new Error("Session not found.");
    if (typeof input.text !== "string" || !input.text.trim() || input.text.length > 8000) throw new Error("Invalid draft length.");
    const provider = !input.provider || input.provider === "auto" ? copilot.effectiveProvider(session) : input.provider;
    if (provider === "online-api" && cloudFallbackForbidden(session.mode)) throw new Error("Online writing suggestions are unavailable for sensitive sessions. Use a private provider.");
    if ((provider === "omniroute" || provider === "codex-app-server") && cloudFallbackForbidden(session.mode) && !session.reasoningCloudConfirmedAt) throw new Error("Confirm Codex reasoning for this sensitive session first.");
    return modelRouter.run({ sessionId: session.id, mode: session.mode, taskType: "writing_suggestions", provider, allowCloudFallback: false, allowThinking: false, recentTranscript: [{ id: "draft", sessionId: session.id, speaker: "user", source: "manual", language: "unknown", text: input.text, createdAt: new Date().toISOString() }] });
  });

  ipcMain.handle("session:end", async (_event, input: { sessionId: string }) => {
    return runEndSessionPipeline(input.sessionId);
  });

  ipcMain.handle("session:generateSummary", async (_event, input: { sessionId: string }) => {
    const session = memory.getSession(input.sessionId);
    if (!session) throw new Error("Session not found.");
    const transcript = memory.getTranscript(session.id, 5000);
    if (!transcript.some(segment => segment.text.trim())) throw new Error("No transcript available; cannot generate summary.");
    try {
      return await generateAndSaveSessionSummary(session, transcript);
    } catch (error) {
      recordLivePipelineEvent("session.summary_generation_failed", { message: "Summary generation failed; previous summary kept.", error: formatError(error) });
      throw error;
    }
  });

  ipcMain.handle("session:exportSummary", async (_event, input: { sessionId: string; format: ReadableExportFormat; language?: SummaryLanguage }) => {
    return exportSessionSummary(input.sessionId, input.format, input.language ?? "zh");
  });
  ipcMain.handle("session:exportTimelineCsv", async (_event, input: { sessionId: string }) => {
    return exportLiveSummaryTimelineCsv(input.sessionId);
  });
  ipcMain.handle("session:exportAll", async (_event, input: { format: ReadableExportFormat; language?: SummaryLanguage }) => {
    return exportAllSessions(input.format, input.language ?? "zh");
  });
  ipcMain.handle("session:emergencyExportCurrent", async (_event, input: { sessionId: string; language?: SummaryLanguage }) => {
    return emergencyExportCurrentSession(input.sessionId, input.language ?? "zh");
  });
}

async function ensureAudioSidecar(): Promise<void> {
  if (sidecarReady && sidecarProcess && !sidecarProcess.killed) return;
  if (sidecarStarting) return sidecarStarting;

  const starting = new Promise<void>((resolve, reject) => {
    const command = resolveAudioSidecarCommand();
    if (!command) {
      reject(new Error("The .NET 8 SDK is required for live audio capture. Install it with: winget install Microsoft.DotNet.SDK.8, then reopen PowerShell."));
      return;
    }

    let settled = false;
    let stderr = "";
    const child = spawn(command.command, command.args, {
      cwd: repoRootDir(),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    sidecarProcess = child;
    sidecarReady = false;

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("Timed out waiting for Windows audio sidecar to become ready."));
    }, 120000);

    const stdout = createInterface({ input: child.stdout });
    stdout.on("line", (line) => {
      try {
        const event = JSON.parse(line) as AudioSidecarEvent;
        if (event.type === "ready" && !settled) {
          sidecarReady = true;
          settled = true;
          clearTimeout(timeout);
          recordLivePipelineEvent("sidecar.ready", { message: `Windows audio sidecar ready (${event.version}).` });
          resolve();
        }
        handleAudioSidecarEvent(event);
      } catch {
        // dotnet run can print build lines before the sidecar emits JSON.
      }
    });

    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    child.on("exit", (code, signal) => {
      sidecarReady = false;
      sidecarProcess = null;
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(new Error(`Windows audio sidecar exited before ready: code ${code ?? "null"}, signal ${signal ?? "null"}${stderr ? `, ${stderr.slice(0, 600)}` : ""}`));
      } else if (liveAudioStatus !== "idle") {
        setLiveAudioStatus("error");
        broadcastAudioEvent({ type: "error", message: "Windows audio sidecar exited", details: `code ${code ?? "null"}, signal ${signal ?? "null"}` });
      }
    });

    child.on("error", (error) => {
      sidecarReady = false;
      sidecarProcess = null;
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(error);
      } else {
        setLiveAudioStatus("error");
        broadcastAudioEvent({ type: "error", message: "Windows audio sidecar process error", details: error.message });
      }
    });
  });

  sidecarStarting = starting.finally(() => {
    sidecarStarting = null;
  });

  return sidecarStarting;
}

function resolveAudioSidecarCommand(): { command: string; args: string[] } | undefined {
  if (app.isPackaged) {
    const packagedExe = path.join(process.resourcesPath, "sidecars", "win-audio-capture", "win-audio-capture.exe");
    if (existsSync(packagedExe)) return { command: packagedExe, args: [] };
    recordError(`Windows audio sidecar missing at ${packagedExe}`);
    return undefined;
  }
  const root = repoRootDir();
  const baseDir = path.join(root, "sidecars", "win-audio-capture");
  const dotnet = resolveDotnetExe();
  const projectPath = path.join(baseDir, "win-audio-capture.csproj");
  if (dotnet && existsSync(projectPath)) return { command: dotnet, args: ["run", "--project", projectPath, "--no-launch-profile"] };

  const debugExe = path.join(baseDir, "bin", "Debug", "net8.0-windows", "win-audio-capture.exe");
  const releaseExe = path.join(baseDir, "bin", "Release", "net8.0-windows", "win-audio-capture.exe");
  if (existsSync(debugExe)) return { command: debugExe, args: [] };
  if (existsSync(releaseExe)) return { command: releaseExe, args: [] };
  return undefined;
}

function resolveDotnetExe(): string | undefined {
  if (process.env.DOTNET_EXE && existsSync(process.env.DOTNET_EXE)) return process.env.DOTNET_EXE;
  const standard = "C:\\Program Files\\dotnet\\dotnet.exe";
  if (existsSync(standard)) return standard;
  return undefined;
}

function handleAudioSidecarEvent(event: AudioSidecarEvent): void {
  if (isDeviceListEvent(event) && pendingDeviceList) {
    clearTimeout(pendingDeviceList.timer);
    pendingDeviceList.resolve(event.devices);
    pendingDeviceList = null;
  }

  if (event.type === "chunk.timer_tick") {
    const source = asLiveAudioSource(event.source);
    const bufferedBytes = typeof event.bufferedBytes === "number" ? event.bufferedBytes : 0;
    recordLivePipelineEvent("chunk.timer_tick", {
      source,
      queueLength: currentAsrQueueLength(),
      message: `Chunk timer tick with ${bufferedBytes} buffered byte(s).`,
    });
  }

  if (event.type === "chunk.write_started") {
    const source = asLiveAudioSource(event.source);
    recordLivePipelineEvent("chunk.write_started", {
      source,
      path: typeof event.path === "string" ? event.path : undefined,
      queueLength: currentAsrQueueLength(),
      message: `Writing WAV chunk (${typeof event.durationMs === "number" ? Math.round(event.durationMs / 1000) : "unknown"}s).`,
    });
  }

  if (event.type === "chunk.final_flush") {
    const source = asLiveAudioSource(event.source);
    recordLivePipelineEvent("chunk.final_flush", {
      source,
      queueLength: currentAsrQueueLength(),
      message: "Stop requested; flushing final buffered audio once.",
    });
  }

  if (event.type === "chunk.write_completed") {
    const source = asLiveAudioSource(event.source);
    const fileSize = typeof event.fileSize === "number" ? event.fileSize : 0;
    recordLivePipelineEvent("chunk.write_completed", {
      source,
      path: typeof event.path === "string" ? event.path : undefined,
      queueLength: currentAsrQueueLength(),
      message: `WAV chunk written (${fileSize} bytes, header ${event.wavHeaderValid === false ? "invalid" : "valid"}${event.final === true ? ", final" : ""}).`,
    });
  }

  if (event.type === "chunk.empty_buffer") {
    const source = asLiveAudioSource(event.source);
    recordLivePipelineEvent("chunk.empty_buffer", {
      source,
      queueLength: currentAsrQueueLength(),
      message: "Chunk timer fired but no audio samples were buffered.",
    });
  }

  if (isChunkEvent(event)) {
    enqueueLiveChunk(event);
    return;
  }

  if (event.type === "error") {
    if (String(event.message).includes("Failed to start") || String(event.message).includes("No capture sources started")) {
      sidecarCaptureRunning = false;
      stopRequested = false;
    }
    setLiveAudioStatus("error");
  }
  if (event.type === "capture.start_ignored_already_running") {
    recordLivePipelineEvent("capture.start_ignored_already_running", { queueLength: currentAsrQueueLength(), message: "Sidecar ignored duplicate start command." });
  }
  if (event.type === "stopped") {
    sidecarCaptureRunning = false;
    logEvent("capture_stop", { reason: event.reason });
    recordLivePipelineEvent("capture.stopped", { queueLength: currentAsrQueueLength(), message: `Sidecar stopped: ${event.reason}.` });
    maybeCompleteStoppedCapture();
  }
  broadcastAudioEvent(event);
}

function asLiveAudioSource(value: unknown): LiveAudioSource | undefined {
  return value === "system" || value === "mic" ? value : undefined;
}

function isDeviceListEvent(event: AudioSidecarEvent): event is Extract<AudioSidecarEvent, { type: "device-list" }> {
  return event.type === "device-list" && Array.isArray((event as { devices?: unknown }).devices);
}

function isChunkEvent(event: AudioSidecarEvent): event is Extract<AudioSidecarEvent, { type: "chunk" }> {
  const candidate = event as Partial<Extract<AudioSidecarEvent, { type: "chunk" }>>;
  return event.type === "chunk"
    && (candidate.source === "system" || candidate.source === "mic")
    && typeof candidate.path === "string"
    && typeof candidate.startMs === "number"
    && typeof candidate.endMs === "number"
    && typeof candidate.durationMs === "number"
    && typeof candidate.rms === "number";
}

function requestAudioDevices(): Promise<Array<{ id: string; name: string; kind: LiveAudioSource }>> {
  if (pendingDeviceList) {
    clearTimeout(pendingDeviceList.timer);
    pendingDeviceList.reject(new Error("Replaced by a newer device-list request."));
    pendingDeviceList = null;
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingDeviceList = null;
      reject(new Error("Timed out waiting for audio device list."));
    }, 10000);
    pendingDeviceList = { resolve, reject, timer };
    sendAudioCommand({ cmd: "list-devices" });
  });
}

function sendAudioCommand(command: unknown): void {
  if (!sidecarProcess || sidecarProcess.killed) {
    if ((command as { cmd?: string }).cmd === "stop" || (command as { cmd?: string }).cmd === "shutdown") return;
    throw new Error("Windows audio sidecar is not running.");
  }
  sidecarProcess.stdin.write(`${JSON.stringify(command)}\n`);
}

function sourcesKey(sources: LiveAudioSource[]): string {
  return [...sources].sort().join("+");
}

function enqueueLiveChunk(chunk: Extract<AudioSidecarEvent, { type: "chunk" }>): void {
  const settings = settingsFromEnv();
  liveChunkCount += 1;
  lastChunkInfo = {
    source: chunk.source,
    durationMs: chunk.durationMs,
    rms: chunk.rms,
    startMs: chunk.startMs,
    endMs: chunk.endMs,
    path: chunk.path,
    fileSize: chunk.fileSize,
    count: liveChunkCount,
  };
  logEvent("chunk_created", { source: chunk.source, durationMs: chunk.durationMs, rms: chunk.rms, startMs: chunk.startMs, endMs: chunk.endMs });
  recordLivePipelineEvent("sidecar.chunk", {
    source: chunk.source,
    path: chunk.path,
    queueLength: currentAsrQueueLength(),
    message: `Chunk received (${Math.round(chunk.durationMs / 1000)}s, rms ${chunk.rms.toFixed(4)}).`,
  });

  if (!settings.audioForceChunk && isSilentChunk(chunk, settings)) {
    broadcastAudioEvent({ type: "skipped", message: "Skipped silent chunk", source: chunk.source, startMs: chunk.startMs, endMs: chunk.endMs, rms: chunk.rms, queueLength: liveChunkQueue.length });
    logEvent("chunk_skipped", { reason: "silent", source: chunk.source, rms: chunk.rms, startMs: chunk.startMs, endMs: chunk.endMs });
    recordLivePipelineEvent("asr.empty", {
      source: chunk.source,
      path: chunk.path,
      queueLength: currentAsrQueueLength(),
      message: "Skipped silent chunk before ASR.",
    });
    safeDeleteTempAudio(chunk.path, chunk.source);
    return;
  }

  const plan = planLiveChunkEnqueue(liveChunkQueue, chunk, {
    maxQueue: settings.liveAsrMaxQueue,
    silentRmsThreshold: settings.silentRmsThreshold,
    saveAudioDebug: true,
  });
  for (const dropped of plan.dropped) {
    safeDeleteTempAudio(dropped.path, dropped.source);
    recordLivePipelineEvent("queue.warning", {
      source: dropped.source,
      path: dropped.path,
      queueLength: currentAsrQueueLength(),
      message: "Dropped low-value queued chunk to make room.",
    });
    logEvent("chunk_dropped", { reason: "queue_low_value", source: dropped.source, rms: dropped.rms, startMs: dropped.startMs });
  }
  liveChunkQueue = plan.queue;
  if (!plan.accepted) {
    lastErrorMessage = plan.warning;
    if (!settings.saveAudioDebug) safeDeleteTempAudio(chunk.path, chunk.source);
    broadcastAudioEvent({ type: "warning", message: plan.warning ?? "ASR queue full; skipped new chunk.", queueLength: liveChunkQueue.length, maxQueue: settings.liveAsrMaxQueue });
    recordLivePipelineEvent("queue.warning", {
      source: chunk.source,
      path: chunk.path,
      queueLength: currentAsrQueueLength(),
      message: plan.warning ?? "ASR queue full; skipped new chunk.",
    });
    logEvent("chunk_skipped", { reason: "queue_full", source: chunk.source, queueLength: liveChunkQueue.length });
    return;
  }
  recordLivePipelineEvent("asr.queued", {
    source: chunk.source,
    path: chunk.path,
    queueLength: currentAsrQueueLength(),
    message: "Chunk queued for transcription.",
  });
  setLiveAudioStatus("chunking");
  broadcastAudioEvent({ ...chunk, queueLength: liveChunkQueue.length, lastChunk: lastChunkInfo });
  void processLiveAsrQueue();
}

async function processLiveAsrQueue(): Promise<void> {
  if (asrProcessing) return;
  asrProcessing = true;
  try {
    while (liveChunkQueue.length) {
      const chunk = liveChunkQueue.shift();
      if (!chunk) break;
      activeAsrChunk = chunk;
      setLiveAudioStatus("transcribing");
      await processLiveChunk(chunk);
      activeAsrChunk = null;
      broadcastAudioEvent({ type: "status", ...getLiveAudioStatus() });
    }
  } finally {
    activeAsrChunk = null;
    asrProcessing = false;
    if (!sidecarCaptureRunning && stopRequested) {
      maybeCompleteStoppedCapture();
    } else if (liveAudioOptions && sidecarCaptureRunning && liveAudioStatus !== "analyzing" && liveAudioStatus !== "error" && liveAudioStatus !== "stopping") {
      setLiveAudioStatus("capturing");
    } else {
      broadcastAudioEvent({ type: "status", ...getLiveAudioStatus() });
    }
  }
}

function maybeCompleteStoppedCapture(): void {
  if (sidecarCaptureRunning || currentAsrQueueLength() > 0 || asrProcessing) {
    broadcastAudioEvent({ type: "status", ...getLiveAudioStatus() });
    return;
  }
  liveAudioOptions = null;
  stopRequested = false;
  if (liveAudioStatus !== "error") setLiveAudioStatus("idle");
  else broadcastAudioEvent({ type: "status", ...getLiveAudioStatus() });
}

async function processLiveChunk(chunk: Extract<AudioSidecarEvent, { type: "chunk" }>): Promise<void> {
  const options = liveAudioOptions;
  const settings = settingsFromEnv();
  try {
    if (!options) return;
    const session = memory.getSession(options.sessionId);
    if (!session) throw new Error(`Session not found: ${options.sessionId}`);
    assertAudioPolicy(session.mode, options.asrProviderId, session.asrCloudConfirmedAt);
    if (!existsSync(chunk.path)) {
      recordLivePipelineEvent("asr.file_missing_before_start", {
        source: chunk.source,
        path: chunk.path,
        queueLength: currentAsrQueueLength(),
        message: "Chunk file was missing before transcription.",
      });
      throw new Error(`Chunk file missing before ASR: ${chunk.path}`);
    }
    recordLivePipelineEvent("asr.file_exists_before_start", {
      source: chunk.source,
      path: chunk.path,
      queueLength: currentAsrQueueLength(),
      message: "Chunk file exists before transcription.",
    });
    const data = readFileSync(chunk.path);
    const relevantMemory = memory.getRelevantMemory(options.sessionId, 12);
    const speaker: Speaker = chunk.source === "mic" ? (options.sources.length === 1 ? "unknown" : "user") : "remote";
    const source: TranscriptSegment["source"] = options.asrProviderId === "openai-gpt-transcribe" ? "openai"
      : options.asrProviderId === "local-qwen3-asr" ? (chunk.source === "mic" ? "microphone" : "system-loopback") : "groq";
    const audioChunk = {
      sessionId: options.sessionId,
      speaker,
      source,
      mimeType: "audio/wav",
      fileName: path.basename(chunk.path),
      data,
      language: options.language,
      prompt: buildASRPrompt({ mode: session.mode, meetingGoalZh: session.meetingGoalZh, glossary: relevantMemory }),
      startMs: chunk.startMs,
      endMs: chunk.endMs,
    };
    lastAsrStatus = "transcribing";
    lastAsrAt = new Date().toISOString();
    lastAsrError = undefined;
    lastAsrProviderModel = options.asrProviderId;
    logEvent("asr_started", { sessionId: options.sessionId, providerId: options.asrProviderId, source: chunk.source, chunkStartMs: chunk.startMs, chunkEndMs: chunk.endMs });
    recordLivePipelineEvent("asr.started", {
      source: chunk.source,
      path: chunk.path,
      queueLength: currentAsrQueueLength(),
      message: `ASR started with ${options.asrProviderId}.`,
    });
    const transcript = await transcribeWithRetry(options.asrProviderId, audioChunk);
    const transcriptText = transcript.text.trim();
    lastAsrAt = new Date().toISOString();
    lastAsrProviderModel = [transcript.providerId, transcript.model].filter(Boolean).join(" / ");
    if (!transcriptText) {
      lastAsrStatus = "empty";
      lastAsrTextPreview = "";
      broadcastAudioEvent({ type: "skipped", message: "ASR returned empty transcript text", source: chunk.source, startMs: chunk.startMs, endMs: chunk.endMs, transcriptChars: 0, queueLength: currentAsrQueueLength() });
      recordLivePipelineEvent("asr.empty", {
        source: chunk.source,
        path: chunk.path,
        queueLength: currentAsrQueueLength(),
        message: "ASR returned empty text.",
      });
      return;
    }
    const segments = transcriptToSegments(transcript, audioChunk)
      .map((segment) => ({ ...segment, text: dedupeLiveTranscriptPrefix(chunk.source, speaker, segment.text) }))
      .filter((segment) => segment.text.trim().length > 0);
    if (!segments.length) {
      lastAsrStatus = "empty";
      lastAsrTextPreview = transcriptText.slice(0, 120);
      broadcastAudioEvent({ type: "skipped", message: "ASR text was a duplicate of the previous live segment", source: chunk.source, startMs: chunk.startMs, endMs: chunk.endMs, transcriptChars: transcriptText.length, queueLength: currentAsrQueueLength() });
      recordLivePipelineEvent("asr.empty", {
        source: chunk.source,
        path: chunk.path,
        queueLength: currentAsrQueueLength(),
        message: "No new transcript remained after overlap dedupe.",
      });
      return;
    }

    const storedSegments = segments.map((segment) => memory.addTranscript(segment));
    copilot.ingest(options.sessionId, storedSegments, options.autoAnalyze);
    lastTranscriptSource = `${chunk.source}/${speaker}`;
    const storedText = storedSegments.map((segment) => segment.text).join(" ").trim();
    lastAsrStatus = "completed";
    lastAsrTextPreview = storedText.slice(0, 120);
    lastAsrError = undefined;
    logEvent("asr_completed", { sessionId: options.sessionId, providerId: transcript.providerId, source: chunk.source, segmentCount: storedSegments.length, transcriptChars: storedText.length, segmentIds: storedSegments.map((segment) => segment.id) });
    recordLivePipelineEvent("asr.completed", {
      source: chunk.source,
      path: chunk.path,
      queueLength: currentAsrQueueLength(),
      message: `ASR completed with ${storedSegments.length} segment(s), ${storedText.length} chars.`,
    });
    recordLivePipelineEvent("transcript.inserted", {
      source: chunk.source,
      path: chunk.path,
      queueLength: currentAsrQueueLength(),
      message: `Inserted ${storedSegments.length} transcript segment(s) into session memory.`,
    });
    recordLivePipelineEvent("transcript.live_inserted", {
      source: chunk.source,
      path: chunk.path,
      queueLength: currentAsrQueueLength(),
      message: `Sent ${storedSegments.length} live transcript segment(s) to renderer.`,
    });
    broadcastAudioEvent({
      type: "transcript.live_inserted",
      source: chunk.source,
      providerId: transcript.providerId,
      model: transcript.model,
      language: transcript.language,
      segments: storedSegments,
      queueLength: currentAsrQueueLength(),
    });
    enqueueSegmentTranslation(session, storedSegments);
    if (options.autoAnalyze && copilot.effectiveProvider(session) !== "codex-app-server") considerLiveAnalysis(options.sessionId, storedText);
  } catch (err) {
    lastErrorMessage = formatError(err);
    lastAsrStatus = "failed";
    lastAsrAt = new Date().toISOString();
    lastAsrError = lastErrorMessage;
    logEvent("asr_failed", { source: chunk.source, error: lastErrorMessage });
    recordLivePipelineEvent("asr.failed", {
      source: chunk.source,
      path: chunk.path,
      queueLength: currentAsrQueueLength(),
      message: "Live ASR chunk failed.",
      error: lastErrorMessage,
    });
    broadcastAudioEvent({ type: "error", message: "Live ASR chunk failed", details: formatError(err), source: chunk.source, path: chunk.path });
  } finally {
    if (!settings.saveAudioDebug) safeDeleteTempAudio(chunk.path, chunk.source, "chunk.deleted_after_asr");
    else recordLivePipelineEvent("chunk.kept_debug", { source: chunk.source, path: chunk.path, queueLength: currentAsrQueueLength(), message: "Kept temporary chunk because audio debug saving is enabled." });
  }
}

async function transcribeWithRetry(providerId: ASRProviderId, chunk: Parameters<typeof asrRouter.transcribe>[1]) {
  try {
    return await asrRouter.transcribe(providerId, chunk);
  } catch (err) {
    if (!shouldRetryASRError(err)) throw err;
    logEvent("asr_retry", { providerId, error: formatError(err) });
    return asrRouter.transcribe(providerId, chunk);
  }
}

function enqueueSegmentTranslation(session: { id: string; mode: ESCopilotMode; rollingSummaryZh?: string }, segments: TranscriptSegment[]): void {
  const pending = segments.filter(segment => !segment.zhTranslation?.trim() && needsChineseTranslation(segment));

  if (!pending.length) return;
  translationQueue.push({
    sessionId: session.id,
    mode: session.mode,
    rollingSummaryZh: session.rollingSummaryZh,
    segments: pending,
  });
  recordLivePipelineEvent("translation.queued", {
    queueLength: translationQueue.length,
    message: `Queued Chinese translation for ${pending.length} transcript segment(s).`,
  });
  void processTranslationQueue();
}

async function processTranslationQueue(): Promise<void> {
  if (translationProcessing) return;
  translationProcessing = true;
  try {
    while (translationQueue.length) {
      const item = translationQueue.shift();
      if (!item) break;
      // Combine adjacent chunks for the same session to avoid one model turn per fragment.
      while (translationQueue[0]?.sessionId === item.sessionId &&
        item.segments.length + translationQueue[0].segments.length <= 12) {
        item.segments.push(...translationQueue.shift()!.segments);
      }
      const segments = item.segments.filter((segment) => !segment.zhTranslation?.trim() && needsChineseTranslation(segment));
      if (!segments.length) continue;
      recordLivePipelineEvent("translation.started", {
        queueLength: translationQueue.length,
        message: `Translation started for ${segments.length} segment(s).`,
      });
      try {
        const session = memory.getSession(item.sessionId);
        if (!session) throw new Error(`Session not found: ${item.sessionId}`);
        const provider = copilot.effectiveProvider(session);
        const output = await (provider === "codex-app-server" ? translationRouter : modelRouter).run({
          sessionId: item.sessionId,
          mode: session.mode,
          taskType: "segment_translation",
          provider,
          allowCloudFallback: false,
          allowThinking: false,
          meetingGoalZh: session.meetingGoalZh,
          rollingSummaryZh: item.rollingSummaryZh ?? session.rollingSummaryZh,
          recentTranscript: segments,
          relevantMemory: memory.getRelevantMemory(item.sessionId, 4),
          userInstruction: "Translate each supplied transcript segment to Chinese. Preserve segment_id exactly.",
        });
        if (!isProviderResult(output)) throw new Error(output.providerError ?? `Translation returned ${output.resultSource ?? "unknown"}`);
        const translations = output.translations ?? [];
        const updatedSegments: TranscriptSegment[] = [];
        for (const translation of translations) {
          if (!segments.some(segment => segment.id === translation.segment_id)) continue;
          const cleaned = normalizeZhTranslation(translation.zh);
          if (!cleaned) continue;
          const updated = memory.updateTranscriptTranslation(translation.segment_id, cleaned);
          if (updated) updatedSegments.push(updated);
        }
        if (!updatedSegments.length) throw new Error("Translation returned no matching segment translations.");
        recordLivePipelineEvent("translation.completed", {
          queueLength: translationQueue.length,
          message: `Saved Chinese translation for ${updatedSegments.length} segment(s).`,
        });
        broadcastAudioEvent({ type: "translation", segments: updatedSegments });
      } catch (err) {
        recordLivePipelineEvent("translation.failed", {
          queueLength: translationQueue.length,
          message: "Transcript translation failed; original transcript remains available.",
          error: formatError(err),
        });
        broadcastAudioEvent({ type: "translation-status", status: "failed", error: formatError(err), segmentIds: segments.map((segment) => segment.id) });
      }
    }
  } finally {
    translationProcessing = false;
  }
}

function dedupeLiveTranscriptPrefix(source: LiveAudioSource, speaker: Speaker, text: string): string {
  const key = `${source}:${speaker}`;
  const previous = previousLiveTranscriptBySourceSpeaker.get(key) ?? "";
  const original = text.trim();
  const cleaned = removeTranscriptPrefix(previous, original);
  if (cleaned !== original) {
    recordLivePipelineEvent("transcript.deduped", {
      source,
      queueLength: currentAsrQueueLength(),
      message: `Removed ${Math.max(0, wordCount(original) - wordCount(cleaned))} repeated overlap word(s).`,
    });
  }
  if (cleaned) previousLiveTranscriptBySourceSpeaker.set(key, `${previous} ${cleaned}`.trim());
  return cleaned;
}

const meetingWords = new Intl.Segmenter("zh", { granularity: "word" });
function wordCount(text: string): number {
  return Array.from(meetingWords.segment(text)).filter(word => word.isWordLike).length;
}

function clearAnalyzedPendingTranscript(): void {
  if (!analysisStartedBufferText) return;
  if (pendingLiveTranscriptText === analysisStartedBufferText) {
    pendingLiveTranscriptText = "";
    pendingLiveTranscriptStartedAtMs = 0;
    return;
  }
  if (pendingLiveTranscriptText.startsWith(analysisStartedBufferText)) {
    pendingLiveTranscriptText = pendingLiveTranscriptText.slice(analysisStartedBufferText.length).trim();
    pendingLiveTranscriptStartedAtMs = pendingLiveTranscriptText ? Date.now() : 0;
  }
}

function considerLiveAnalysis(sessionId: string, transcriptText: string): void {
  const latestWords = wordCount(transcriptText);
  if (!latestWords) return;
  const now = Date.now();
  if (!pendingLiveTranscriptText.trim()) pendingLiveTranscriptStartedAtMs = now;
  pendingLiveTranscriptText = `${pendingLiveTranscriptText} ${transcriptText}`.trim();

  const accumulatedWords = wordCount(pendingLiveTranscriptText);
  const referenceMs = lastAnalysisAt ? new Date(lastAnalysisAt).getTime() : pendingLiveTranscriptStartedAtMs;
  const elapsedMs = now - referenceMs;
  recordLivePipelineEvent("analysis.buffer_updated", {
    queueLength: currentAsrQueueLength(),
    message: `Pending live transcript buffer now has ${accumulatedWords} word(s).`,
  });
  if (latestWords < MIN_LIVE_ANALYSIS_LATEST_WORDS && accumulatedWords < MIN_LIVE_ANALYSIS_ACCUMULATED_WORDS) {
    recordLivePipelineEvent("analysis.queued", {
      queueLength: currentAsrQueueLength(),
      message: `Holding analysis for more transcript (${accumulatedWords}/${MIN_LIVE_ANALYSIS_ACCUMULATED_WORDS} words).`,
    });
  }

  if (analysisRunning) {
    pendingAnalysis = true;
    liveAnalysisStatus = "pending";
    broadcastAudioEvent({ type: "analysis-status", analysisStatus: liveAnalysisStatus, lastAnalysisAt });
    recordLivePipelineEvent("analysis.queued", { queueLength: currentAsrQueueLength(), message: "Analysis is running; queued another pass." });
    return;
  }

  if (accumulatedWords >= MIN_LIVE_ANALYSIS_ACCUMULATED_WORDS || (accumulatedWords >= MIN_LIVE_ANALYSIS_LATEST_WORDS && elapsedMs >= LIVE_ANALYSIS_MAX_WAIT_MS)) {
    scheduleLiveAnalysis(sessionId, 2000, "analysis trigger threshold met");
    return;
  }

  if (accumulatedWords < MIN_LIVE_ANALYSIS_LATEST_WORDS) return;

  const delayMs = Math.max(2000, LIVE_ANALYSIS_MAX_WAIT_MS - elapsedMs);
  scheduleLiveAnalysis(sessionId, delayMs, "waiting for enough live transcript");
}

function scheduleLiveAnalysis(sessionId: string, delayMs = 2000, reason = "queued"): void {
  if (analysisTimer) clearTimeout(analysisTimer);
  liveAnalysisStatus = analysisRunning ? "pending" : "queued";
  broadcastAudioEvent({ type: "analysis-status", analysisStatus: liveAnalysisStatus, lastAnalysisAt });
  recordLivePipelineEvent("analysis.queued", { queueLength: currentAsrQueueLength(), message: `${reason}; running in ${Math.round(delayMs / 1000)}s.` });
  analysisTimer = setTimeout(() => {
    analysisTimer = null;
    void runLiveAnalysis(sessionId);
  }, delayMs);
}

async function runLiveAnalysis(sessionId: string): Promise<void> {
  if (analysisRunning) {
    pendingAnalysis = true;
    liveAnalysisStatus = "pending";
    broadcastAudioEvent({ type: "analysis-status", analysisStatus: liveAnalysisStatus, lastAnalysisAt });
    recordLivePipelineEvent("analysis.queued", { queueLength: currentAsrQueueLength(), message: "Analysis already running; marked pending." });
    return;
  }
  if (!pendingLiveTranscriptText.trim()) {
    liveAnalysisStatus = "idle";
    broadcastAudioEvent({ type: "analysis-status", analysisStatus: liveAnalysisStatus, lastAnalysisAt });
    return;
  }
  const pendingWords = wordCount(pendingLiveTranscriptText);
  const referenceMs = lastAnalysisAt ? new Date(lastAnalysisAt).getTime() : pendingLiveTranscriptStartedAtMs;
  const elapsedMs = Date.now() - referenceMs;
  if (pendingWords < MIN_LIVE_ANALYSIS_LATEST_WORDS) {
    liveAnalysisStatus = "queued";
    broadcastAudioEvent({ type: "analysis-status", analysisStatus: liveAnalysisStatus, lastAnalysisAt });
    recordLivePipelineEvent("analysis.queued", { queueLength: currentAsrQueueLength(), message: `Waiting for more transcript before analysis (${pendingWords}/${MIN_LIVE_ANALYSIS_LATEST_WORDS} words).` });
    return;
  }
  if (pendingWords < MIN_LIVE_ANALYSIS_ACCUMULATED_WORDS && elapsedMs < LIVE_ANALYSIS_MAX_WAIT_MS) {
    scheduleLiveAnalysis(sessionId, Math.max(2000, LIVE_ANALYSIS_MAX_WAIT_MS - elapsedMs), "waiting for enough live transcript");
    return;
  }
  analysisRunning = true;
  pendingAnalysis = false;
  liveAnalysisStatus = "running";
  analysisStartedBufferText = pendingLiveTranscriptText;
  setLiveAudioStatus("analyzing");
  try {
    const session = memory.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const pendingBufferSegment: TranscriptSegment = {
      id: `live-pending-buffer-${Date.now()}`,
      sessionId,
      speaker: "unknown",
      source: "imported",
      language: "mixed",
      text: analysisStartedBufferText,
      createdAt: new Date().toISOString(),
    };
    const request: TaskRequest = {
      sessionId,
      mode: session.mode,
      taskType: "realtime_summary",
      provider: "home-qwen-llamacpp",
      allowCloudFallback: false,
      allowThinking: false,
      meetingGoalZh: session.meetingGoalZh,
      rollingSummaryZh: session.rollingSummaryZh,
      recentTranscript: [...memory.getRecentTranscript(sessionId, 8), pendingBufferSegment],
      relevantMemory: memory.getRelevantMemory(sessionId, 6),
      userInstruction: "Live update only. Treat the final transcript item as the complete pending live transcript buffer. Keep the Chinese summary, risk note, and reply options concise.",
    };
    logEvent("analysis_started", { sessionId, provider: request.provider, taskType: request.taskType });
    recordLivePipelineEvent("analysis.started", {
      queueLength: currentAsrQueueLength(),
      message: `Home Qwen analysis started with ${wordCount(analysisStartedBufferText)} pending words.`,
    });
    const output: ModelTaskResponse = enrichKeyTermsForOutput(await modelRouter.run(request), request.recentTranscript);
    lastResultSource = output.resultSource;
    if (!isProviderResult(output)) {
      lastErrorMessage = isLiveTimeoutFallback(output) ? "Home Qwen timeout" : (output.providerError ?? "Home Qwen fallback");
      lastAnalysisError = output.providerError ?? lastErrorMessage;
      liveAnalysisStatus = "error";
      logEvent("analysis_failed", { sessionId, resultSource: output.resultSource, error: lastAnalysisError });
      recordLivePipelineEvent("analysis.failed", { queueLength: currentAsrQueueLength(), message: `Home Qwen returned ${output.resultSource}; keeping previous live summary.`, error: lastAnalysisError });
      broadcastAudioEvent({ type: "error", message: lastErrorMessage, details: lastAnalysisError });
      return;
    }
    lastAnalysisAt = new Date().toISOString();
    lastAnalysisError = undefined;
    liveAnalysisStatus = "idle";
    logEvent("analysis_completed", { sessionId, providerId: output.providerId, resultSource: output.resultSource, summaryChars: output.summary_zh.length, actionItems: output.action_items?.length ?? 0 });
    const summaryHistoryItem = saveLiveSummaryHistoryItem(request, output, analysisStartedBufferText);
    clearAnalyzedPendingTranscript();
    recordLivePipelineEvent("analysis.completed", {
      queueLength: currentAsrQueueLength(),
      message: `Home Qwen analysis completed from ${output.providerId ?? "home-qwen-llamacpp"} (${output.resultSource ?? "unknown"}).`,
    });
    broadcastAudioEvent({ type: "analysis", output, summaryHistoryItem });
  } catch (err) {
    lastErrorMessage = formatError(err);
    lastAnalysisError = lastErrorMessage;
    liveAnalysisStatus = "error";
    logEvent("analysis_failed", { sessionId, error: lastErrorMessage });
    recordLivePipelineEvent("analysis.failed", { queueLength: currentAsrQueueLength(), message: "Home Qwen analysis failed.", error: lastErrorMessage });
    broadcastAudioEvent({ type: "error", message: "Live analysis failed", details: formatError(err) });
  } finally {
    analysisRunning = false;
    analysisStartedBufferText = "";
    if (pendingAnalysis && pendingLiveTranscriptText.trim()) {
      pendingAnalysis = false;
      scheduleLiveAnalysis(sessionId, 2000, "pending transcript arrived during analysis");
    } else if (liveAudioOptions && liveAudioStatus !== "error") {
      setLiveAudioStatus("capturing");
    } else {
      broadcastAudioEvent({ type: "status", ...getLiveAudioStatus() });
    }
  }
}

function isLiveTimeoutFallback(output: ModelTaskResponse): boolean {
  if (output.resultSource !== "fallback") return false;
  const message = `${output.providerError ?? ""} ${output.summary_zh ?? ""}`.toLowerCase();
  return message.includes("timeout") || message.includes("timed out") || message.includes("abort");
}

function isProviderResult(output: ModelTaskResponse): boolean {
  return output.resultSource === "provider" || output.resultSource === "provider_partial";
}

function setLiveAudioStatus(status: LiveAudioStatus): void {
  liveAudioStatus = status;
  broadcastAudioEvent({ type: "status", ...getLiveAudioStatus() });
}

function getLiveAudioStatus(): {
  status: LiveAudioStatus;
  queueLength: number;
  maxQueue: number;
  capturing: boolean;
  analysisStatus: typeof liveAnalysisStatus;
  presetProvider?: ASRProviderId;
  llmProvider: string;
  lastChunk?: typeof lastChunkInfo;
  lastTranscriptSource?: string;
  lastResultSource?: ModelTaskResponse["resultSource"];
  lastErrorMessage?: string;
  lastAsrStatus: string;
  lastAsrTextPreview: string;
  lastAsrProviderModel: string;
  lastAsrAt?: string;
  lastAsrError?: string;
  lastAnalysisAt?: string;
  lastAnalysisError?: string;
} {
  const snapshot = copilot?.getSnapshot();
  const session = snapshot?.sessionId ? memory.getSession(snapshot.sessionId) : undefined;
  return {
    status: liveAudioStatus,
    queueLength: currentAsrQueueLength(),
    maxQueue: settingsFromEnv().liveAsrMaxQueue,
    capturing: sidecarCaptureRunning,
    analysisStatus: liveAnalysisStatus,
    presetProvider: liveAudioOptions?.asrProviderId,
    llmProvider: session ? copilot.effectiveProvider(session) : "home-qwen-llamacpp",
    lastChunk: lastChunkInfo,
    lastTranscriptSource,
    lastResultSource,
    lastErrorMessage,
    lastAsrStatus,
    lastAsrTextPreview,
    lastAsrProviderModel,
    lastAsrAt,
    lastAsrError,
    lastAnalysisAt,
    lastAnalysisError,
  };
}

function broadcastAudioEvent(event: unknown): void {
  mainWindow?.webContents.send("audio:event", event);
}

function currentAsrQueueLength(): number {
  return liveChunkQueue.length + (activeAsrChunk ? 1 : 0);
}

function recordLivePipelineEvent(
  name: LivePipelineEventName,
  input: Omit<Partial<LivePipelineEvent>, "type" | "name" | "timestamp"> & { message: string },
): LivePipelineEvent {
  const event: LivePipelineEvent = {
    type: "pipeline-event",
    name,
    timestamp: new Date().toISOString(),
    source: input.source,
    path: input.path,
    queueLength: input.queueLength,
    message: input.message,
    error: input.error,
  };
  livePipelineEvents.push(event);
  while (livePipelineEvents.length > 20) livePipelineEvents.shift();
  broadcastAudioEvent(event);
  const line = diagnosticLine(event);
  console.log("[ESCopilot:live-pipeline]", line);
  try {
    const logs = runtimePaths().logsDir;
    mkdirSync(logs, { recursive: true });
    appendFileSync(path.join(logs, "live-pipeline.log"), `${line}\n`, "utf8");
  } catch {
  }
  return event;
}

async function runModelTaskAndStoreActions(request: TaskRequest): Promise<ModelTaskResponse & { summaryHistoryItem?: SummaryHistoryItem }> {
  const output = enrichKeyTermsForOutput(await modelRouter.run(request), request.recentTranscript);
  const summaryHistoryItem = saveLiveSummaryHistoryItem(request, output);
  if (output.action_items?.length) {
    for (const action of output.action_items) {
      memory.addActionItem({
        sessionId: request.sessionId,
        owner: action.owner ?? "user",
        actionZh: action.action_zh,
        actionEn: action.action_en,
        dueDate: action.due_date,
        status: "open",
      });
    }
  }
  if (request.taskType === "meeting_summary") {
    const normalized = normalizeMeetingSummaryResponse(output);
    if (normalized.session_summary_zh) memory.updateRollingSummary(request.sessionId, normalized.session_summary_zh);
  }
  return summaryHistoryItem ? { ...output, summaryHistoryItem } : output;
}

function saveLiveSummaryHistoryItem(request: TaskRequest, output: ModelTaskResponse, sourceTranscriptPreview?: string): SummaryHistoryItem | undefined {
  if (request.taskType !== "realtime_summary") return undefined;
  if (!isProviderResult(output) || !output.summary_zh.trim()) return undefined;

  const transcript = request.recentTranscript.filter((segment) => segment.text.trim());
  const starts = transcript.map((segment) => segment.startMs).filter((value): value is number => typeof value === "number");
  const ends = transcript.map((segment) => segment.endMs).filter((value): value is number => typeof value === "number");
  const preview = (sourceTranscriptPreview?.trim() || transcript.map((segment) => segment.text.trim()).join(" ")).slice(0, 240);
  return memory.addLiveSummaryItem({
    sessionId: request.sessionId,
    providerId: output.providerId ?? request.provider ?? "home-qwen-llamacpp",
    resultSource: output.resultSource ?? "provider",
    summary_zh: output.summary_zh,
    summary_en: output.summary_en,
    key_points_zh: output.key_points_zh?.slice(0, 3) ?? [],
    key_terms: output.key_terms?.slice(0, 5) ?? [],
    risk_level: output.risk_level,
    risk_notes_zh: output.risk_notes_zh,
    sourceTranscriptStartMs: starts.length ? Math.min(...starts) : undefined,
    sourceTranscriptEndMs: ends.length ? Math.max(...ends) : undefined,
    sourceTranscriptPreview: preview || undefined,
  });
}

function enrichKeyTermsForOutput(output: ModelTaskResponse, transcript: TranscriptSegment[]): ModelTaskResponse {
  const current = output.key_terms ?? [];
  if (current.length) return { ...output, key_terms: current.slice(0, 5) };
  const fallback = extractFallbackKeyTermsFromTranscript(transcript, 5);
  if (!fallback.length) return output;
  return { ...output, key_terms: fallback };
}

async function runEndSessionPipeline(sessionId: string): Promise<SessionSummaryRecord | null> {
  const session = memory.getSession(sessionId);
  if (!session) throw new Error(`Session not found: ${sessionId}`);
  recordLivePipelineEvent("session.end_requested", { queueLength: currentAsrQueueLength(), message: "End Session requested." });
  try {
    if (preparingCapture?.sessionId === sessionId) {
      preparingCapture = undefined;
      setLiveAudioStatus("idle");
    }
    await stopLiveCaptureForFinalization(sessionId);
    await waitForAsrQueueDrain(120000);
    await copilot.finish(sessionId);
    await waitForLiveAnalysisToSettle(45000);

    const fullTranscript = memory.getTranscript(sessionId, 5000);
    recordLivePipelineEvent("session.transcript_loaded", {
      queueLength: currentAsrQueueLength(),
      message: `Loaded ${fullTranscript.length} transcript segment(s) for final summary.`,
    });
    if (!fullTranscript.some((segment) => segment.text.trim())) {
      resetLiveStateAfterSessionEnd(sessionId);
      recordLivePipelineEvent("session.end_completed", { message: "Session ended without transcript; no summary requested." });
      return null;
    }
    const summary = await generateAndSaveSessionSummary(session, fullTranscript);
    resetLiveStateAfterSessionEnd(sessionId);
    recordLivePipelineEvent("session.end_completed", {
      queueLength: currentAsrQueueLength(),
      message: "End Session completed with saved final summary.",
    });
    return summary;
  } catch (err) {
    const message = formatError(err);
    recordLivePipelineEvent("session.summary_generation_failed", {
      queueLength: currentAsrQueueLength(),
      message: message.startsWith("No transcript available") ? message : "Summary generation failed.",
      error: message.startsWith("No transcript available") ? undefined : message,
    });
    resetLiveStateAfterSessionEnd(sessionId);
    throw err;
  }
}

async function stopLiveCaptureForFinalization(sessionId: string): Promise<void> {
  if (liveAudioOptions?.sessionId !== sessionId && !sidecarCaptureRunning) return;
  if (sidecarCaptureRunning || liveAudioOptions?.sessionId === sessionId) {
    recordLivePipelineEvent("session.capture_stop_requested", {
      queueLength: currentAsrQueueLength(),
      message: "Waiting for capture stop and final chunk flush before final summary.",
    });
    if (!stopRequested) {
      stopRequested = true;
      setLiveAudioStatus("stopping");
      sendAudioCommand({ cmd: "stop" });
    }
    await waitUntil(() => !sidecarCaptureRunning, 30000, "capture stop/final flush");
  }
}

async function waitForAsrQueueDrain(timeoutMs: number): Promise<void> {
  recordLivePipelineEvent("session.waiting_for_asr_queue", {
    queueLength: currentAsrQueueLength(),
    message: "Waiting for live ASR queue to drain.",
  });
  await waitUntil(() => currentAsrQueueLength() === 0 && !asrProcessing, timeoutMs, "ASR queue drain");
  if (!sidecarCaptureRunning && stopRequested) maybeCompleteStoppedCapture();
  recordLivePipelineEvent("session.asr_queue_drained", {
    queueLength: currentAsrQueueLength(),
    message: "Live ASR queue drained.",
  });
}

async function waitForLiveAnalysisToSettle(timeoutMs: number): Promise<void> {
  recordLivePipelineEvent("session.waiting_for_analysis", {
    queueLength: currentAsrQueueLength(),
    message: "Waiting for running live analysis to settle.",
  });
  if (analysisTimer) {
    clearTimeout(analysisTimer);
    analysisTimer = null;
  }
  await waitUntil(() => !analysisRunning, timeoutMs, "live analysis settle");
  pendingAnalysis = false;
  if (!liveAudioOptions && liveAudioStatus !== "error") {
    liveAnalysisStatus = "idle";
    setLiveAudioStatus("idle");
    broadcastAudioEvent({ type: "analysis-status", analysisStatus: liveAnalysisStatus, lastAnalysisAt });
  }
}

function resetLiveStateAfterSessionEnd(sessionId: string): void {
  if (sidecarCaptureRunning || asrProcessing || currentAsrQueueLength() > 0 || analysisRunning) {
    broadcastAudioEvent({ type: "status", ...getLiveAudioStatus() });
    return;
  }

  if (analysisTimer) {
    clearTimeout(analysisTimer);
    analysisTimer = null;
  }
  pendingAnalysis = false;
  pendingLiveTranscriptText = "";
  pendingLiveTranscriptStartedAtMs = 0;
  analysisStartedBufferText = "";

  if (liveAudioOptions?.sessionId === sessionId) liveAudioOptions = null;
  stopRequested = false;
  liveAnalysisStatus = "idle";
  if (liveAudioStatus !== "error") setLiveAudioStatus("idle");
  else broadcastAudioEvent({ type: "status", ...getLiveAudioStatus() });
  broadcastAudioEvent({ type: "analysis-status", analysisStatus: liveAnalysisStatus, lastAnalysisAt });
}

async function generateAndSaveSessionSummary(session: SessionRecord, fullTranscript: TranscriptSegment[]): Promise<SessionSummaryRecord> {
  recordLivePipelineEvent("session.summary_generation_started", {
    queueLength: currentAsrQueueLength(),
    message: `Generating final meeting summary from ${fullTranscript.length} transcript segment(s).`,
  });
  logEvent("end_session_summary_started", { sessionId: session.id, transcriptCount: fullTranscript.length });
  const output = await modelRouter.run({
    sessionId: session.id,
    mode: session.mode,
    taskType: "meeting_summary",
    provider: copilot.effectiveProvider(session),
    allowCloudFallback: false,
    allowThinking: copilot.effectiveProvider(session) === "codex-app-server",
    meetingGoalZh: session.meetingGoalZh,
    rollingSummaryZh: session.rollingSummaryZh,
    recentTranscript: fullTranscript,
    relevantMemory: memory.getRelevantMemory(session.id, 12),
    userInstruction: buildEndSessionInstruction(session.mode),
  });
  if (!isProviderResult(output)) {
    throw new Error(`Summary generation failed: ${output.providerError ?? `model returned ${output.resultSource ?? "unknown"}`}`);
  }
  const normalized = normalizeMeetingSummaryResponse(output);
  if (!meetingSummaryHasContent(normalized) || !normalized.session_summary_zh.trim()) {
    throw new Error("Summary generation failed: model returned an empty summary.");
  }
  const summary = saveNormalizedMeetingSummary(session.id, normalized, output);
  recordLivePipelineEvent("session.summary_generation_completed", {
    queueLength: currentAsrQueueLength(),
    message: `Saved final summary with ${summary.actionItems.length} action item(s).`,
  });
  logEvent("end_session_completed", { sessionId: session.id, resultSource: summary.resultSource, summaryChars: summary.sessionSummaryZh.length, actionItems: summary.actionItems.length });
  return summary;
}

function saveNormalizedMeetingSummary(sessionId: string, summaryResult: MeetingSummaryResult, output: ModelTaskResponse): SessionSummaryRecord {
  for (const action of summaryResult.action_items) {
    memory.addActionItem({
      sessionId,
      owner: action.owner ?? "user",
      actionZh: action.action_zh,
      actionEn: action.action_en,
      dueDate: action.due_date,
      status: action.status === "done" || action.status === "cancelled" ? action.status : "open",
    });
  }
  return memory.saveSessionSummary({
    sessionId,
    sessionSummaryZh: summaryResult.session_summary_zh,
    sessionSummaryEn: summaryResult.session_summary_en,
    keyPointsZh: summaryResult.key_points_zh,
    decisionsMade: summaryResult.decisions_made,
    decisions: summaryResult.decisions,
    unresolvedQuestions: summaryResult.unresolved_questions.map((item) => item.zh || item.en || "").filter(Boolean),
    unresolvedQuestionItems: summaryResult.unresolved_questions,
    risks: summaryResult.risks.map((item) => item.zh || item.en || "").filter(Boolean),
    riskItems: summaryResult.risks,
    actionItems: summaryResult.action_items,
    tasks: summaryResult.tasks,
    followupEmailEn: summaryResult.followup_email_en,
    followupEmailZh: summaryResult.followup_email_zh,
    providerId: output.providerId,
    resultSource: output.resultSource,
  });
}

async function waitUntil(predicate: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}.`);
    await sleep(250);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildEndSessionInstruction(mode: ESCopilotMode): string {
  const base = "Produce the final end-session package. Include what the other party asked for, what the user agreed to, what the user did not agree to, money/payment/cost changes, deadlines, documents needed, risks, decisions, and tasks. Do not draft follow-up emails.";
  switch (mode) {
    case "builder": return `${base} Builder focus: variation, cost breakdown, GST, completion date, written approval, defects, payment.`;
    case "doctor": return `${base} Doctor focus: diagnosis or possible diagnosis, tests, medications, dosage, side effects, red flags, follow-up. Do not present it as medical advice.`;
    case "lawyer": return `${base} Lawyer focus: deadlines, documents, settlement, liability, written advice. Do not present it as legal advice.`;
    case "accountant": return `${base} Accountant focus: BAS, GST, PAYG, deductions, deadlines, documents. Do not present it as accounting or tax advice.`;
    case "court-safe": return `${base} Court Safe focus: manual notes only; remind this is not an official court transcript.`;
    default: return base;
  }
}

function exportSessionSummary(sessionId: string, format: ReadableExportFormat, language: SummaryLanguage): { path: string; fallbackUsed?: boolean } {
  return runExportAction("current-session", () => exportCurrentSessionReadable({
    memory,
    sessionId,
    format,
    language,
    exportDir: resolveConfiguredPath(settingsFromEnv().exportDir),
    appVersion: app.getVersion(),
  }));
}

function exportLiveSummaryTimelineCsv(sessionId: string): { path: string; fallbackUsed?: boolean } {
  return runExportAction("live-summary-timeline-csv", () => exportLiveTimelineCsvReadable({
    memory,
    sessionId,
    exportDir: resolveConfiguredPath(settingsFromEnv().exportDir),
    appVersion: app.getVersion(),
  }));
}

function exportAllSessions(format: ReadableExportFormat, language: SummaryLanguage): { path: string; fallbackUsed?: boolean } {
  return runExportAction("all-sessions", () => exportAllSessionsReadable({
    memory,
    format,
    language,
    exportDir: resolveConfiguredPath(settingsFromEnv().exportDir),
    appVersion: app.getVersion(),
  }));
}

function emergencyExportCurrentSession(sessionId: string, language: SummaryLanguage): { path: string; fallbackUsed?: boolean } {
  return runExportAction("emergency-current-session", () => exportCurrentSessionReadable({
    memory,
    sessionId,
    format: "markdown",
    language,
    exportDir: resolveConfiguredPath(settingsFromEnv().exportDir),
    fallbackDir: app.getPath("desktop"),
    appVersion: app.getVersion(),
    emergency: true,
  }));
}

function runExportAction<T extends { path: string; fallbackUsed?: boolean }>(kind: string, action: () => T): T {
  try {
    ensureRuntimeDirectories();
    lastExportStatus = "running";
    lastExportError = "";
    const result = action();
    lastExportStatus = result.fallbackUsed ? "success_fallback" : "success";
    lastExportPath = result.path;
    logEvent("export_completed", { kind, path: result.path, fallbackUsed: result.fallbackUsed === true });
    return result;
  } catch (err) {
    lastExportStatus = "failed";
    lastExportError = formatError(err);
    recordError(`Export failed (${kind}): ${lastExportError}`);
    logEvent("export_failed", { kind, error: lastExportError });
    throw err instanceof Error ? err : new Error(String(err));
  }
}

function getSessionManagementSnapshot() {
  const sessions = memory.listSessions(200).map((session) => ({
    ...session,
    stats: memory.getSessionStats(session.id),
  }));
  return {
    sessions,
    storageSizeBytes: directorySizeSafe(resolveConfiguredPath(settingsFromEnv().storageDir))
      + directorySizeSafe(resolveConfiguredPath(settingsFromEnv().audioTempDir))
      + directorySizeSafe(resolveConfiguredPath(settingsFromEnv().exportDir)),
  };
}

function deleteSessionData(sessionId: string): void {
  memory.deleteSession(sessionId);
  const audioDir = path.join(resolveConfiguredPath(settingsFromEnv().audioTempDir), sessionId);
  if (isPathInside(audioDir, resolveConfiguredPath(settingsFromEnv().audioTempDir)) && existsSync(audioDir)) {
    rmSync(audioDir, { recursive: true, force: true });
  }
  logEvent("session_deleted", { sessionId });
}

function clearAudioTempDirectories(): void {
  const tempDir = resolveConfiguredPath(settingsFromEnv().audioTempDir);
  if (!existsSync(tempDir)) return;
  for (const entry of readdirSync(tempDir)) {
    const target = path.join(tempDir, entry);
    if (isPathInside(target, tempDir)) rmSync(target, { recursive: true, force: true });
  }
}

function exportFullSession(sessionId: string): { path: string; fallbackUsed?: boolean } {
  return exportSessionSummary(sessionId, "markdown", "zh");
}

function buildDiagnosticSummary(input: { mode: ESCopilotMode; captureStatus: string; asrProvider: ASRProviderId; llmProvider: string }): string {
  const settings = settingsFromEnv();
  const paths = runtimePaths();
  const status = getLiveAudioStatus();
  return [
    "ESCopilot Diagnostic Summary",
    `App version: ${app.getVersion()}`,
    `Mode: ${input.mode}`,
    `Capture status: ${input.captureStatus}`,
    `ASR provider: ${input.asrProvider}`,
    `LLM provider: ${input.llmProvider}`,
    `Home Qwen base URL: ${settings.homeLlamaBaseUrl}`,
    `Home Qwen API key exists: ${Boolean(settings.homeLlamaApiKey) ? "yes" : "no"}`,
    `Groq API key exists: ${Boolean(settings.groqApiKey) ? "yes" : "no"}`,
    `Local ASR status: ${settings.localAsrEnabled ? "configured" : "unavailable"}`,
    `Queue length: ${status.queueLength}/${status.maxQueue}`,
    `Sidecar status: ${sidecarReady ? "ready" : sidecarProcess ? "starting" : "not running"}`,
    `Storage dir: ${resolveConfiguredPath(settings.storageDir)}`,
    `Logs dir: ${paths.logsDir}`,
    `Last errors: ${lastErrors.length ? lastErrors.slice(-5).join(" | ") : "none"}`,
    "Transcript text: omitted by default",
  ].join("\n");
}

async function runMeetingReadinessCheck(input: { mode: ESCopilotMode; asrProvider: ASRProviderId; llmProvider: string }) {
  const checks: Array<{ name: string; ok: boolean; message: string }> = [];
  const settings = settingsFromEnv();
  const settingsErrors = validateUserSettingsOverrides(userSettingsOverrides);
  checks.push({ name: "config", ok: settingsErrors.length === 0, message: settingsErrors.length ? settingsErrors.join(" ") : "configuration values look valid" });
  checks.push({ name: "storage writable", ...checkWritableDirectory(resolveConfiguredPath(settings.storageDir)) });
  checks.push({ name: "audio temp writable", ...checkWritableDirectory(resolveConfiguredPath(settings.audioTempDir)) });
  const llmHealth = await modelRouter.health();
  const home = llmHealth.find((item) => item.providerId === "home-qwen-llamacpp");
  checks.push({ name: "Home Qwen", ok: home?.ok === true, message: home?.message ?? "not checked" });
  const asrHealth = await asrRouter.health();
  const asr = asrHealth.find((item) => item.providerId === input.asrProvider);
  checks.push({ name: "ASR provider", ok: asr?.ok === true, message: asr?.message ?? "not checked" });
  checks.push({ name: "audio sidecar", ok: Boolean(resolveAudioSidecarCommand()), message: resolveAudioSidecarCommand() ? "sidecar executable/project available" : "Windows audio sidecar not found" });
  const sensitive = ["doctor", "lawyer", "accountant"].includes(input.mode);
  checks.push({ name: "sensitive mode policy", ok: input.mode !== "court-safe" && (!sensitive || input.asrProvider === "local-qwen3-asr" || (input.asrProvider.startsWith("groq-") && Boolean(settings.groqApiKey))), message: input.mode === "court-safe" ? "Manual only" : sensitive ? "OpenAI audio disabled; Groq requires confirmation" : "normal mode" });
  const ready = checks.every((check) => check.ok);
  return { status: ready ? "Ready" : "Needs attention", checks, generatedAt: new Date().toISOString() };
}

function checkWritableDirectory(dir: string): { ok: boolean; message: string } {
  try {
    mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.escopilot-write-test-${Date.now()}.tmp`);
    writeFileSync(probe, "ok", "utf8");
    unlinkSync(probe);
    return { ok: true, message: dir };
  } catch (err) {
    return { ok: false, message: formatError(err) };
  }
}

function directorySizeSafe(dir: string): number {
  try {
    if (!existsSync(dir)) return 0;
    let total = 0;
    for (const entry of readdirSync(dir)) {
      const target = path.join(dir, entry);
      const stat = statSync(target);
      total += stat.isDirectory() ? directorySizeSafe(target) : stat.size;
    }
    return total;
  } catch {
    return 0;
  }
}

function isPathInside(target: string, root: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function resolveConfiguredPath(configuredPath: string): string {
  if (path.isAbsolute(configuredPath)) return configuredPath;
  return path.resolve(app.isPackaged ? runtimePaths().dataDir : repoRootDir(), configuredPath);
}

function safeDeleteTempAudio(filePath: string, source?: LiveAudioSource, eventName: "chunk.deleted" | "chunk.deleted_after_asr" = "chunk.deleted"): void {
  try {
    unlinkSync(filePath);
    recordLivePipelineEvent(eventName, {
      source,
      path: filePath,
      queueLength: currentAsrQueueLength(),
      message: eventName === "chunk.deleted_after_asr" ? "Deleted temporary audio chunk after ASR finished." : "Deleted temporary audio chunk.",
    });
  } catch {
  }
}

function formatError(err: unknown): string {
  return redactReasoningError(err instanceof Error ? err.message : String(err), Object.entries(process.env).filter(([name]) => /KEY|TOKEN|SECRET|PASSWORD/i.test(name)).map(([, value]) => value ?? ""));
}

function recordError(message: string): void {
  lastErrors.push(`${new Date().toISOString()} ${message}`);
  while (lastErrors.length > 20) lastErrors.shift();
}

function diagnosticLine(payload: object): string {
  const secrets = Object.entries(process.env).filter(([name]) => /KEY|TOKEN|SECRET|PASSWORD/i.test(name)).map(([, value]) => value ?? "");
  const verbose = process.env.ESCOPILOT_VERBOSE_LOGS === "true";
  return JSON.stringify(payload, (key, value) => {
    if (!verbose && /^(?:message|error|details|text|preview|transcript|prompt|rawOutput)$/i.test(key)) return undefined;
    return typeof value === "string" ? redactReasoningError(value, secrets) : value;
  });
}

function logEvent(event: string, details: Record<string, unknown> = {}): void {
  const payload = { event, at: new Date().toISOString(), ...details };
  if (String(event).includes("failed") || details.error) recordError(`${event}: ${details.error ?? details.message ?? "see logs"}`);
  const line = diagnosticLine(payload);
  console.log("[ESCopilot:event]", line);
  try {
    const logs = runtimePaths().logsDir;
    mkdirSync(logs, { recursive: true });
    appendFileSync(path.join(logs, "escopilot.log"), `${line}\n`, "utf8");
  } catch {
  }
}

function shutdownAudioSidecar(): void {
  if (analysisTimer) clearTimeout(analysisTimer);
  try {
    sendAudioCommand({ cmd: "shutdown" });
  } catch {
  }
  if (sidecarProcess && !sidecarProcess.killed) sidecarProcess.kill();
  sidecarProcess = null;
  sidecarReady = false;
}

app.whenReady().then(() => {
  if (isEmergencyExportMode()) {
    runPackagedEmergencyExportCli()
      .then(() => app.exit(0))
      .catch((err) => {
        const message = formatError(err);
        const logPath = path.join(path.dirname(process.execPath), "logs", "emergency-export.log");
        console.error(message);
        try {
          mkdirSync(path.dirname(logPath), { recursive: true });
          appendFileSync(logPath, `${new Date().toISOString()} ERROR ${message}\n`, "utf8");
        } catch {
        }
        app.exit(1);
      });
    return;
  }
  try {
    initServices();
  } catch {
    dialog.showErrorBox("E&S Copilot", "Cannot open protected settings or session storage. Check write access, the original Windows account, escopilot.db.key and any existing ESCOPILOT_MEMORY_KEY. Do not delete the database or key.");
    app.exit(1);
    return;
  }
  registerIpc();
  createWindow();
  registerCopilotHotkeys();
  void copilot.preflightCheck({
    asr: Boolean(settingsFromEnv().groqApiKey || process.env.OPENAI_API_KEY || settingsFromEnv().localAsrEnabled),
    audio: async () => { try { await ensureAudioSidecar(); return (await requestAudioDevices()).length > 0; } catch { return false; } },
  });
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
let servicesClosed = false;
app.on("before-quit", event => {
  if (servicesClosed) return;
  event.preventDefault();
  if (appQuitting) return;
  appQuitting = true;
  for (const accelerator of registeredCopilotHotkeys) globalShortcut.unregister(accelerator);
  shutdownAudioSidecar();
  void Promise.all([copilot?.dispose(), translationRouter?.dispose()]).finally(() => {
    memory?.close();
    servicesClosed = true;
    app.quit();
  });
});

function mimeTypeForPath(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case ".m4a": return "audio/mp4";
    case ".mp3": return "audio/mpeg";
    case ".wav": return "audio/wav";
    case ".webm": return "audio/webm";
    case ".mp4": return "audio/mp4";
    default: return "application/octet-stream";
  }
}

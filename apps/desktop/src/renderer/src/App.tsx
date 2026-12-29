import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import {
  cloudFallbackForbidden,
  defaultASRProvider,
  defaultCloudAllowed,
  formatTimelineRange,
  isGroqProvider,
  needsChineseTranslation,
  modeToSensitivity,
  PERMANENT_SAFE_REPLIES,
  requiresGroqConfirmation,
  selectLiveKeyPoints,
  selectLiveRiskNotes,
  selectLiveSummaryText,
  type ASRProviderId,
  type CopilotSnapshot,
  type ESCopilotMode,
  type LLMProviderId,
  type ModelTaskResponse,
  type ProviderHealth,
  type ReplyOption,
  type SessionRecord,
  type SessionSummaryRecord,
  type Speaker,
  type SummaryHistoryItem,
  type TaskType,
  type TranscriptSegment,
} from "@escopilot/shared";
import { CopilotControls, ReasoningSettingsPanel, useCopilot } from "./Copilot";
import { Activity, ArrowDown, ChevronLeft, ChevronRight, FileText, Languages, PenLine, Plus, Settings, X } from "lucide-react";
import { WritingView } from "./WritingView";
import { fitPanelSizes, friendlyUiError, isNearScrollBottom, sessionStatusLabel } from "./uiState";

type ViewId = "live" | "summary" | "writing" | "settings";
type ASRLanguage = "auto" | "en" | "zh";
type SessionBundle = { session: SessionRecord; recentTranscript: TranscriptSegment[]; relevantMemory: []; sessionSummary?: SessionSummaryRecord; summaryHistory?: SummaryHistoryItem[] };
type ModelTaskResponseWithHistory = ModelTaskResponse & { summaryHistoryItem?: SummaryHistoryItem };
type ProviderOption = { id: LLMProviderId; label: string };
type ProviderListResponse = { providers: ProviderOption[]; mockEnabled: boolean; localAsrEnabled: boolean };
type ProviderHealthResponse = { llm: ProviderHealth[]; asr: ProviderHealth[] };
type AudioFileSelection = { path: string; name: string };
type ASRFileResult = { providerId: ASRProviderId; model?: string; language: TranscriptSegment["language"]; segments: TranscriptSegment[] };
type LiveAudioSource = "system" | "mic";
type CapturePreset = "video-meeting" | "in-person" | "both";
type ReplyStatus = "idle" | "replies.generating" | "replies.regenerating" | "replies.completed" | "replies.failed";
type SummaryLanguage = "zh" | "en";
type LiveLayoutState = {
  transcriptWidth: number;
  currentMeaningWidth: number;
  riskWidth: number;
  mainAreaHeight: number;
  replyDockHeight: number;
};
type SettingsDraft = {
  defaultMode: ESCopilotMode;
  homeQwenBaseUrl: string;
  homeQwenApiKey: string;
  homeQwenModel: string;
  homeQwenTimeoutMs: number;
  groqApiKey: string;
  groqAsrModel: "whisper-large-v3-turbo" | "whisper-large-v3";
  groqAsrTimeoutMs: number;
  localAsrEnabled: boolean;
  localAsrBaseUrl: string;
  localAsrApiKey: string;
  localAsrModel: string;
  localAsrTimeoutMs: number;
  audioChunkSeconds: number;
  audioOverlapMs: number;
  audioVadEnabled: boolean;
  audioVadRmsThreshold: number;
  audioForceChunk: boolean;
  audioTempDir: string;
  saveAudioDebug: boolean;
  liveAsrMaxQueue: number;
  storageDir: string;
  exportDir: string;
  verboseLogs: boolean;
};
type SettingsSnapshot = {
  source: { envPath: string; settingsPath: string; configSource: string; packaged: boolean; dataDir: string; logsDir: string; storageDir: string; exportDir: string; audioTempDir: string; configWarning?: string };
  diagnostics: {
    meeting: { defaultMode: ESCopilotMode };
    openAiAudioConfigured?: boolean;
    openAiReservedUsd?: number;
    homeQwen: { baseUrl: string; model: string; timeoutMs: number; apiKeyExists: boolean; apiKeyMasked: string };
    groqAsr: { defaultModel: SettingsDraft["groqAsrModel"]; timeoutMs: number; apiKeyExists: boolean; apiKeyMasked: string };
    localAsr: { enabled: boolean; baseUrl: string; model: string; timeoutMs: number; apiKeyExists: boolean; apiKeyMasked: string };
    audioCapture: { chunkSeconds: number; overlapMs: number; vadEnabled: boolean; vadRmsThreshold: number; forceChunk: boolean; tempDir: string; saveAudioDebug: boolean; maxQueueLength: number };
    storageExport: { storageDir: string; exportDir: string };
    privacySafety: { cloudFallbackAllowed: boolean; mockEnabled: boolean };
    model: { lastModelError: string; lastRawParserError: string; lastModelTaskType: TaskType | ""; lastProviderId: LLMProviderId | ""; resultSource: ModelTaskResponse["resultSource"] | ""; updatedAt: string };
    runtime: {
      storageDir: string;
      storageDirExists: boolean;
      exportDir: string;
      exportDirExists: boolean;
      logsDir: string;
      logsDirExists: boolean;
      audioTempDir: string;
      audioTempDirExists: boolean;
      databasePath: string;
      databaseExists: boolean;
      walExists: boolean;
      shmExists: boolean;
      memoryKeyExists: boolean;
      pathWarnings: string[];
      lastExportStatus: string;
      lastExportPath: string;
      lastExportError: string;
    };
  };
};
type SessionManagementSnapshot = {
  sessions: Array<SessionRecord & { stats: { transcriptCount: number; actionCount: number; hasSummary: boolean } }>;
  storageSizeBytes: number;
};
type ReadinessResult = { status: "Ready" | "Needs attention"; generatedAt: string; checks: Array<{ name: string; ok: boolean; message: string }> };
type AudioDeviceInfo = { id: string; name: string; kind: LiveAudioSource };
type LiveAudioStatus = "idle" | "starting" | "capturing" | "chunking" | "transcribing" | "analyzing" | "stopping" | "error";
type LivePipelineEvent = {
  type: "pipeline-event";
  name: string;
  timestamp: string;
  source?: LiveAudioSource;
  path?: string;
  queueLength?: number;
  message: string;
  error?: string;
};
type LiveAudioEvent =
  | { type: "status"; status: LiveAudioStatus; queueLength: number; maxQueue: number; capturing: boolean; analysisStatus?: string; lastChunk?: { source: LiveAudioSource; durationMs: number; rms: number; startMs?: number; endMs?: number; path?: string; fileSize?: number; count?: number }; lastTranscriptSource?: string; lastResultSource?: ModelTaskResponse["resultSource"]; lastErrorMessage?: string; lastAsrStatus?: string; lastAsrTextPreview?: string; lastAsrProviderModel?: string; lastAsrAt?: string; lastAsrError?: string; lastAnalysisAt?: string; lastAnalysisError?: string }
  | { type: "level"; source: LiveAudioSource; rms: number; peak: number }
  | { type: "transcript" | "transcript.live_inserted"; source: LiveAudioSource; providerId: ASRProviderId; model?: string; language: TranscriptSegment["language"]; segments: TranscriptSegment[]; queueLength: number }
  | { type: "translation"; segments: TranscriptSegment[] }
  | { type: "translation-status"; status: "failed"; error?: string; segmentIds?: string[] }
  | { type: "analysis"; output: ModelTaskResponse; summaryHistoryItem?: SummaryHistoryItem }
  | { type: "analysis-status"; analysisStatus: string; lastAnalysisAt?: string }
  | { type: "skipped"; message: string; source?: LiveAudioSource; startMs?: number; endMs?: number; rms?: number; transcriptChars?: number; queueLength: number }
  | { type: "warning"; message: string; queueLength?: number; maxQueue?: number }
  | { type: "error"; message: string; details?: string }
  | { type: "stopped"; reason: string }
  | LivePipelineEvent;

const MODES: ESCopilotMode[] = ["builder", "lawyer", "accountant", "doctor", "court-safe", "general"];
const DEFAULT_PROVIDER_OPTIONS: ProviderOption[] = [
  { id: "codex-app-server", label: "Codex App Server / ChatGPT subscription" },
  { id: "home-qwen-llamacpp", label: "Home Qwen via llama.cpp" },
  { id: "auto", label: "Auto" },
];
const LIVE_LAYOUT_STORAGE_KEY = "escopilot.liveLayout.v1";
const DEFAULT_LIVE_LAYOUT: LiveLayoutState = {
  transcriptWidth: 480,
  currentMeaningWidth: 660,
  riskWidth: 360,
  mainAreaHeight: 500,
  replyDockHeight: 260,
};
const LIVE_LAYOUT_MIN = {
  transcriptWidth: 280,
  currentMeaningWidth: 340,
  riskWidth: 240,
  mainAreaHeight: 320,
  replyDockHeight: 140,
};

function emptyOutput(): ModelTaskResponse {
  return { summary_zh: "", key_terms: [], risk_level: "none", risk_notes_zh: "", reply_options: [] };
}

export function App() {
  const copyToastTimer = useRef<number | undefined>();
  useEffect(() => () => window.clearTimeout(copyToastTimer.current), []);
  const copilotSnapshot = useCopilot();
  const activeSessionId = useRef<string>();
  const initialized = useRef(false);
  const settingsDirty = useRef(false);
  const sessionAction = useRef(false);
  const taskRunning = useRef(false);
  const [activeView, setActiveView] = useState<ViewId>("live");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mode, setMode] = useState<ESCopilotMode>("general");
  const [session, setSession] = useState<SessionRecord | null>(null);
  const [recentTranscript, setRecentTranscript] = useState<TranscriptSegment[]>([]);
  const [manualText, setManualText] = useState("");
  const [speaker, setSpeaker] = useState<Speaker>("remote");
  const [output, setOutput] = useState<ModelTaskResponse>(emptyOutput());
  const [summaryHistory, setSummaryHistory] = useState<SummaryHistoryItem[]>([]);
  const [status, setStatus] = useState("Ready");
  const [providerHealth, setProviderHealth] = useState<ProviderHealthResponse | null>(null);
  const [providerOptions, setProviderOptions] = useState<ProviderOption[]>(DEFAULT_PROVIDER_OPTIONS);
  const [selectedProvider, setSelectedProvider] = useState<LLMProviderId>("codex-app-server");
  const [mockEnabled, setMockEnabled] = useState(false);
  const [localAsrEnabled, setLocalAsrEnabled] = useState(false);
  const [selectedAudioFile, setSelectedAudioFile] = useState<AudioFileSelection | null>(null);
  const [asrProvider, setAsrProvider] = useState<ASRProviderId>("groq-whisper-large-v3-turbo");
  const [asrLanguage, setAsrLanguage] = useState<ASRLanguage>("auto");
  const [asrSpeaker, setAsrSpeaker] = useState<Speaker>("remote");
  const [autoAnalyzeAfterAsr, setAutoAnalyzeAfterAsr] = useState(true);
  const [asrError, setAsrError] = useState("");
  const [capturePreset, setCapturePreset] = useState<CapturePreset>("in-person");
  const [captureSystem, setCaptureSystem] = useState(false);
  const [captureMic, setCaptureMic] = useState(true);
  const openAiConsents = useRef(new Set<string>());
  const [liveChunkSeconds, setLiveChunkSeconds] = useState(8);
  const [liveAsrProvider, setLiveAsrProvider] = useState<ASRProviderId>("groq-whisper-large-v3-turbo");
  const [liveLanguage, setLiveLanguage] = useState<ASRLanguage>("auto");
  const [liveAutoAnalyze, setLiveAutoAnalyze] = useState(true);
  const [liveAudioStatus, setLiveAudioStatus] = useState<LiveAudioStatus>("idle");
  const [liveCapturing, setLiveCapturing] = useState(false);
  const [liveQueueLength, setLiveQueueLength] = useState(0);
  const [liveMaxQueue, setLiveMaxQueue] = useState(3);
  const [audioLevels, setAudioLevels] = useState<Record<LiveAudioSource, { rms: number; peak: number }>>({ system: { rms: 0, peak: 0 }, mic: { rms: 0, peak: 0 } });
  const [lastLiveAsrResult, setLastLiveAsrResult] = useState("");
  const [lastAsrStatus, setLastAsrStatus] = useState("idle");
  const [lastAsrProviderModel, setLastAsrProviderModel] = useState("");
  const [lastAsrAt, setLastAsrAt] = useState("");
  const [lastAsrError, setLastAsrError] = useState("");
  const [lastAnalysisAt, setLastAnalysisAt] = useState("");
  const [lastAnalysisError, setLastAnalysisError] = useState("");
  const [livePipelineEvents, setLivePipelineEvents] = useState<LivePipelineEvent[]>([]);
  const [liveError, setLiveError] = useState("");
  const [audioDevices, setAudioDevices] = useState<AudioDeviceInfo[]>([]);
  const [liveAnalysisStatus, setLiveAnalysisStatus] = useState("idle");
  const [lastChunkText, setLastChunkText] = useState("none");
  const [lastTranscriptSource, setLastTranscriptSource] = useState("none");
  const [lastResultSource, setLastResultSource] = useState("none");
  const [largeTextMode, setLargeTextMode] = useState(false);
  const [replyStatus, setReplyStatus] = useState<ReplyStatus>("idle");
  const [showTranslations, setShowTranslations] = useState(true);
  const [translationFailedIds, setTranslationFailedIds] = useState<Set<string>>(new Set());
  const [copyToast, setCopyToast] = useState("");
  const [endSessionStatus, setEndSessionStatus] = useState("idle");
  const [sessionSummary, setSessionSummary] = useState<SessionSummaryRecord | null>(null);
  const [exportMessage, setExportMessage] = useState("");
  const [audioDetailsOpen, setAudioDetailsOpen] = useState(false);
  const [settingsSnapshot, setSettingsSnapshot] = useState<SettingsSnapshot | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<SettingsDraft | null>(null);
  const [settingsMessage, setSettingsMessage] = useState("");
  const [sessionManagement, setSessionManagement] = useState<SessionManagementSnapshot | null>(null);
  const [selectedManagedSessionId, setSelectedManagedSessionId] = useState("");
  const [readinessResult, setReadinessResult] = useState<ReadinessResult | null>(null);
  const [diagnosticSummary, setDiagnosticSummary] = useState("");
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsHaveChanges, setSettingsHaveChanges] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [modelTaskBusy, setModelTaskBusy] = useState<TaskType | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [summaryError, setSummaryError] = useState("");
  const [diagnosticBusy, setDiagnosticBusy] = useState("");

  const policy = useMemo(() => ({
    sensitivity: modeToSensitivity(mode),
    asr: liveAsrProvider,
    llm: selectedProvider,
    cloud: defaultCloudAllowed(mode),
  }), [mode, selectedProvider, liveAsrProvider]);

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    void (async () => {
      const available = await loadProviders();
      const snapshot = await loadSettings();
      await loadLivePipelineEvents();
      await loadSessionManagement();
      const defaultMode = snapshot?.diagnostics.meeting.defaultMode ?? "general";
      setMode(defaultMode);
      await createSession(defaultMode, available.localAsrEnabled);
    })().catch(() => setStatus("Session setup failed. Open Settings to check configuration."));
  }, []);

  useEffect(() => {
    if (!session || session.mode === mode) return;
    void syncCurrentSessionMode(mode, true).catch(() => { setMode(session.mode); setStatus("Context update failed; previous context kept."); });
  }, [mode, session?.id, session?.mode]);

  useEffect(() => {
    if (activeView !== "summary" || !session) return;
    const id = session.id;
    void window.escopilot.getSession(id).then(value => {
      const bundle = value as SessionBundle | undefined;
      if (!bundle || activeSessionId.current !== id) return;
      setRecentTranscript(items => appendUniqueSegments(items, bundle.recentTranscript));
      setSummaryHistory(items => appendUniqueSummaryHistory(items, bundle.summaryHistory ?? []));
      setSessionSummary(bundle.sessionSummary ?? null);
    }).catch(error => setSummaryError(friendlyUiError(error, "Loading session")));
    void loadSessionManagement().catch(() => {});
  }, [activeView, session?.id]);

  useEffect(() => {
    return window.escopilot.onAudioEvent((payload) => {
      const event = payload as LiveAudioEvent;
      if (event.type === "pipeline-event") {
        setLivePipelineEvents((items) => [...items, event].slice(-20));
        return;
      }
      const eventSession = (payload as { sessionId?: string }).sessionId
        ?? ("segments" in event ? event.segments[0]?.sessionId : undefined)
        ?? (event.type === "analysis" ? event.summaryHistoryItem?.sessionId : undefined);
      if (eventSession && eventSession !== activeSessionId.current) return;
      if (event.type === "status") {
        setLiveAudioStatus(event.status);
        setLiveCapturing(event.capturing);
        setLiveQueueLength(event.queueLength);
        setLiveMaxQueue(event.maxQueue);
        if (event.analysisStatus) setLiveAnalysisStatus(event.analysisStatus);
        if (event.lastChunk) {
          const chunkName = event.lastChunk.path ? event.lastChunk.path.split(/[\\/]/).pop() : "";
          setLastChunkText(`#${event.lastChunk.count ?? "?"} ${event.lastChunk.source} ${Math.round(event.lastChunk.durationMs / 1000)}s rms ${event.lastChunk.rms.toFixed(4)}${chunkName ? ` ${chunkName}` : ""}`);
        }
        if (event.lastTranscriptSource) setLastTranscriptSource(event.lastTranscriptSource);
        if (event.lastResultSource) setLastResultSource(event.lastResultSource);
        if (event.lastErrorMessage !== undefined) setLiveError(friendlyLiveError(event.lastErrorMessage));
        if (event.lastAsrStatus) setLastAsrStatus(event.lastAsrStatus);
        if (event.lastAsrTextPreview !== undefined) setLastLiveAsrResult(event.lastAsrTextPreview);
        if (event.lastAsrProviderModel !== undefined) setLastAsrProviderModel(event.lastAsrProviderModel);
        if (event.lastAsrAt !== undefined) setLastAsrAt(event.lastAsrAt);
        if (event.lastAsrError !== undefined) {
          setLastAsrError(friendlyLiveError(event.lastAsrError));
          if (event.lastAsrError) setLiveError(friendlyLiveError(event.lastAsrError));
        }
        if (event.lastAnalysisAt !== undefined) setLastAnalysisAt(event.lastAnalysisAt);
        if (event.lastAnalysisError !== undefined) {
          setLastAnalysisError(friendlyLiveError(event.lastAnalysisError));
          if (event.lastAnalysisError) setLiveError(friendlyLiveError(event.lastAnalysisError));
        }
        return;
      }
      if (event.type === "level") {
        setAudioLevels((levels) => ({ ...levels, [event.source]: { rms: event.rms, peak: event.peak } }));
        return;
      }
      if (event.type === "transcript" || event.type === "transcript.live_inserted") {
        setRecentTranscript((items) => appendUniqueSegments(items, event.segments).slice(-5000));
        setLiveQueueLength(event.queueLength);
        setLastTranscriptSource(event.source === "mic" ? "mic / 我方" : "system / 对方");
        setLastLiveAsrResult(event.segments.map((segment) => segment.text).join(" ").slice(0, 120));
        setLastAsrStatus("completed");
        setLastAsrProviderModel([event.providerId, event.model].filter(Boolean).join(" / "));
        setLastAsrAt(new Date().toISOString());
        setLastAsrError("");
        setStatus(isGroqProvider(event.providerId) ? "ASR result from Groq" : `ASR result from ${event.providerId}`);
        void window.escopilot.ackTranscriptUiUpdated({ segmentIds: event.segments.map((segment) => segment.id), queueLength: event.queueLength }).catch(() => {});
        return;
      }
      if (event.type === "translation") {
        setRecentTranscript((items) => mergeTranslatedSegments(items, event.segments));
        setTranslationFailedIds((items) => {
          const next = new Set(items);
          for (const segment of event.segments) next.delete(segment.id);
          return next;
        });
        setStatus("Transcript translation updated");
        return;
      }
      if (event.type === "translation-status") {
        if (event.segmentIds?.length) {
          setTranslationFailedIds((items) => {
            const next = new Set(items);
            for (const id of event.segmentIds ?? []) next.add(id);
            return next;
          });
        }
        setStatus("Translation failed; original transcript kept");
        return;
      }
      if (event.type === "analysis") {
        setOutput((previous) => mergeModelTaskOutput(previous, event.output, "realtime_summary"));
        const item = event.summaryHistoryItem;
        if (item) setSummaryHistory((items) => appendUniqueSummaryHistory(items, [item]));
        setLastResultSource(event.output.resultSource ?? "unknown");
        setLastAnalysisError("");
        if (event.output.resultSource !== "fallback" && event.output.reply_options.length) setReplyStatus("replies.completed");
        setStatus(friendlyModelStatus("realtime_summary", event.output));
        void loadSettings().catch(() => {});
        return;
      }
      if (event.type === "analysis-status") {
        setLiveAnalysisStatus(event.analysisStatus);
        if (event.lastAnalysisAt) setLastAnalysisAt(event.lastAnalysisAt);
        return;
      }
      if (event.type === "skipped") {
        setLiveError(/empty|speech|silence/i.test(event.message) ? "ASR completed but no speech detected." : friendlyLiveError(event.message));
        setLiveQueueLength(event.queueLength);
        if (event.message.toLowerCase().includes("empty")) setLastAsrStatus("empty");
        return;
      }
      if (event.type === "warning") {
        setLiveError(/queue/i.test(event.message) ? "Transcription is catching up. Your meeting audio is still being processed." : friendlyLiveError(event.message));
        if (typeof event.queueLength === "number") setLiveQueueLength(event.queueLength);
        if (typeof event.maxQueue === "number") setLiveMaxQueue(event.maxQueue);
        return;
      }
      if (event.type === "error") {
        setLiveError(friendlyLiveError(event.details ? `${event.message}: ${event.details}` : event.message));
        const isAnalysisError = /analysis|Home Qwen|Codex/i.test(event.message);
        if (isAnalysisError) setLastAnalysisError(friendlyLiveError(event.details ?? event.message));
        else setLastAsrError(friendlyLiveError(event.details ?? event.message));
        if (event.message.includes("ASR")) setLastAsrStatus("failed");
        setStatus(isAnalysisError ? "Current meaning update failed; previous result kept" : "Live audio needs attention");
        if (isAnalysisError) void loadSettings().catch(() => {});
        return;
      }
      if (event.type === "stopped") {
        setLiveAudioStatus("idle");
        setLiveCapturing(false);
      }
    });
  }, []);

  async function loadProviders() {
    const response = await window.escopilot.listProviders() as ProviderListResponse;
    setProviderOptions(normalizeProviderOptions(response));
    setMockEnabled(response.mockEnabled);
    setLocalAsrEnabled(response.localAsrEnabled);
    return response;
  }

  async function loadSettings(replaceDraft = false): Promise<SettingsSnapshot> {
    const snapshot = await window.escopilot.getSettings() as SettingsSnapshot;
    setSettingsSnapshot(snapshot);
    if (replaceDraft || !settingsDirty.current) {
      setSettingsDraft(settingsDraftFromSnapshot(snapshot));
      settingsDirty.current = false;
      setSettingsHaveChanges(false);
    }
    return snapshot;
  }

  async function loadLivePipelineEvents() {
    const events = await window.escopilot.getLivePipelineEvents() as LivePipelineEvent[];
    setLivePipelineEvents(events.slice(-20));
  }

  async function saveSettings() {
    if (!settingsDraft || settingsSaving) return;
    setSettingsSaving(true);
    setSettingsMessage("Saving settings...");
    try {
      const payload = settingsPayloadFromDraft(settingsDraft);
      const snapshot = await window.escopilot.saveSettings(payload) as SettingsSnapshot;
      setSettingsSnapshot(snapshot);
      setSettingsDraft(settingsDraftFromSnapshot(snapshot));
      settingsDirty.current = false;
      setSettingsHaveChanges(false);
      await loadProviders();
      setSettingsMessage("Settings saved. Secrets remain masked after save.");
    } catch (err) {
      setSettingsMessage(friendlyUiError(err, "Saving settings"));
    } finally {
      setSettingsSaving(false);
    }
  }

  function editSettingsDraft(draft: SettingsDraft) {
    settingsDirty.current = true;
    setSettingsHaveChanges(true);
    setSettingsDraft(draft);
  }

  async function runDiagnosticAction(label: string, action: () => Promise<unknown>) {
    if (diagnosticBusy) return;
    setDiagnosticBusy(label);
    setSettingsMessage(`${label}...`);
    try { await action(); setSettingsMessage(previous => previous === `${label}...` ? `${label} complete.` : previous); }
    catch (error) { setSettingsMessage(friendlyUiError(error, label)); }
    finally { setDiagnosticBusy(""); }
  }

  async function loadSessionManagement() {
    const snapshot = await window.escopilot.listManagedSessions() as SessionManagementSnapshot;
    setSessionManagement(snapshot);
    if (!selectedManagedSessionId && snapshot.sessions[0]) setSelectedManagedSessionId(snapshot.sessions[0].id);
  }

  async function openManagedSession(sessionId: string) {
    if (sessionBusy || taskRunning.current || liveCapturing || liveQueueLength > 0) {
      setSummaryError("Stop capture and wait for the current update before switching sessions.");
      setSettingsMessage("Stop capture and wait for the current update before switching sessions.");
      return;
    }
    try {
    try { await window.escopilot.copilotActivate(sessionId); }
    catch { setSettingsMessage("Stop capture and wait for transcription before switching sessions."); return; }
    const bundle = await window.escopilot.getSession(sessionId) as SessionBundle | undefined;
    if (!bundle) return;
    adoptSession(bundle.session);
    setMode(bundle.session.mode);
    setRecentTranscript(bundle.recentTranscript);
    setSessionSummary(bundle.sessionSummary ?? null);
    setSummaryHistory(bundle.summaryHistory ?? []);
    setEndSessionStatus(sessionSummaryHasContent(bundle.sessionSummary ?? null) ? "complete" : "idle");
    setSummaryError("");
    setExportMessage("");
    setOutput(emptyOutput());
    setActiveView("summary");
    setStatus("Opened previous session");
    } catch (error) {
      const message = friendlyUiError(error, "Opening session");
      setSummaryError(message); setSettingsMessage(message);
    }
  }

  async function deleteManagedSession(sessionId: string) {
    if (!window.confirm("Delete this session and its stored transcript/summary?")) return;
    const snapshot = await window.escopilot.deleteSession(sessionId) as SessionManagementSnapshot;
    setSessionManagement(snapshot);
    if (session?.id === sessionId) await createSession(mode);
    setSettingsMessage("Session deleted.");
  }

  async function deleteAllSessions() {
    if (!window.confirm("Delete all sessions, transcripts, summaries, and temp audio?")) return;
    const snapshot = await window.escopilot.deleteAllSessions() as SessionManagementSnapshot;
    setSessionManagement(snapshot);
    await createSession(mode);
    setSettingsMessage("All sessions deleted.");
  }

  async function exportManagedSession(sessionId: string) {
    const result = await window.escopilot.exportFullSession(sessionId) as { path: string };
    setSettingsMessage(`Exported session to ${result.path}`);
  }

  async function copyDiagnosticSummary() {
    const text = await window.escopilot.copyDiagnosticSummary({
      mode,
      captureStatus: liveAudioStatus,
      asrProvider: liveAsrProvider,
      llmProvider: selectedProvider,
    }) as string;
    setDiagnosticSummary(text);
    await navigator.clipboard.writeText(text);
    setSettingsMessage("Diagnostic summary copied.");
  }

  async function runReadinessCheck() {
    setSettingsMessage("Running meeting readiness check...");
    const result = await window.escopilot.runReadinessCheck({
      mode,
      asrProvider: liveAsrProvider,
      llmProvider: selectedProvider,
    }) as ReadinessResult;
    setReadinessResult(result);
    setSettingsMessage(`Readiness: ${result.status}`);
  }

  async function createSession(nextMode: ESCopilotMode = mode, localEnabled = localAsrEnabled) {
    if (sessionAction.current || taskRunning.current || liveCapturing || liveQueueLength > 0 || liveAudioStatus === "starting" || liveAudioStatus === "stopping") {
      setStatus("Wait for capture, transcription and the current AI update before creating a new session.");
      return;
    }
    sessionAction.current = true;
    setSessionBusy(true);
    try {
    setStatus("Creating session...");
    setMode(nextMode);
    applyCapturePreset(defaultCapturePreset(nextMode));
    const defaultAsr = preferredMeetingAsr(nextMode, localEnabled);
    const created = await window.escopilot.createSession({
      mode: nextMode,
      title: defaultSessionTitle(nextMode),
      meetingGoalZh: defaultMeetingGoal(nextMode),
    }) as SessionRecord;
    adoptSession(created);
    setRecentTranscript([]);
    setOutput(emptyOutput());
    setSummaryHistory([]);
    setAsrProvider(defaultAsr);
    setLiveAsrProvider(defaultAsr);
    setManualText("");
    setTranslationFailedIds(new Set());
    setSessionSummary(null);
    setExportMessage("");
    setAsrError("");
    setLiveError("");
    setLastAsrError("");
    setLastAnalysisError("");
    setLastLiveAsrResult("");
    setLastChunkText("none");
    setLastAsrStatus("idle");
    setAudioLevels({ system: { rms: 0, peak: 0 }, mic: { rms: 0, peak: 0 } });
    setSummaryError("");
    resetLiveUiAfterSessionEnd();
    setEndSessionStatus("idle");
    setStatus("Session ready");
    await loadSessionManagement();
    } catch (error) {
      setStatus(friendlyUiError(error, "New session"));
    } finally {
      sessionAction.current = false;
      setSessionBusy(false);
    }
  }

  async function changeMode(nextMode: ESCopilotMode) {
    if (!session) {
      await createSession(nextMode);
      return;
    }
    if (sessionBusy || liveCapturing || session.status === "ended") return;
    setSessionBusy(true);
    try {
      const updated = await syncCurrentSessionMode(nextMode, false);
      if (!updated) return;
      setMode(updated.mode);
      applyCapturePreset(defaultCapturePreset(updated.mode));
      const defaultAsr = preferredMeetingAsr(updated.mode, localAsrEnabled);
      setAsrProvider(defaultAsr);
      setLiveAsrProvider(defaultAsr);
    } catch { setStatus("Context update failed; previous context kept."); }
    finally { setSessionBusy(false); }
  }

  async function syncCurrentSessionMode(nextMode: ESCopilotMode, quiet: boolean): Promise<SessionRecord | undefined> {
    if (!session) return undefined;
    if (session.mode === nextMode) return session;
    const updated = await window.escopilot.updateSessionMode({
      sessionId: session.id,
      mode: nextMode,
      title: session.title === defaultSessionTitle(session.mode) ? defaultSessionTitle(nextMode) : undefined,
      meetingGoalZh: session.meetingGoalZh === defaultMeetingGoal(session.mode) ? defaultMeetingGoal(nextMode) : undefined,
    }) as SessionRecord | undefined;
    if (updated) {
      adoptSession(updated);
      if (!quiet) setStatus(`Context set to ${formatModeLabel(nextMode)}`);
      await loadLivePipelineEvents().catch(() => {});
    }
    return updated;
  }

  async function sessionForCurrentMode(): Promise<SessionRecord | undefined> {
    if (!session) return undefined;
    if (session.mode === mode) return session;
    return syncCurrentSessionMode(mode, true);
  }

  async function refreshBundle(): Promise<SessionBundle | undefined> {
    if (!session) return undefined;
    const bundle = await window.escopilot.getSession(session.id) as SessionBundle | undefined;
    if (bundle && bundle.session.id !== activeSessionId.current) return undefined;
    if (bundle) {
      adoptSession(bundle.session);
      setRecentTranscript(items => appendUniqueSegments(items, bundle.recentTranscript));
      setSessionSummary(bundle.sessionSummary ?? null);
      setSummaryHistory(items => appendUniqueSummaryHistory(items, bundle.summaryHistory ?? []));
    }
    return bundle;
  }

  function adoptSession(next: SessionRecord) {
    activeSessionId.current = next.id;
    setSession(next);
    setSelectedProvider(cloudFallbackForbidden(next.mode) && !next.reasoningCloudConfirmedAt ? "home-qwen-llamacpp"
      : next.llmProvider === "omniroute" ? "codex-app-server" : next.llmProvider);
  }

  async function chooseModelProvider(provider: LLMProviderId) {
    if (!session) return;
    const needsConsent = provider === "codex-app-server" && cloudFallbackForbidden(session.mode) && !session.reasoningCloudConfirmedAt;
    if (needsConsent && !window.confirm("Codex sends this session's transcript text to OpenAI using your ChatGPT subscription. Continue for this sensitive session?")) return;
    try {
      adoptSession(await window.escopilot.copilotUpdateSession({ provider, confirmCloud: needsConsent }));
      setSettingsMessage("Session reasoning provider updated.");
    } catch { setSettingsMessage("Provider update failed. Previous provider kept."); }
  }

  async function addTranscript(): Promise<boolean> {
    if (!session || !manualText.trim() || session.status === "ended" || sessionBusy) return false;
    try {
    const currentSession = await sessionForCurrentMode();
    if (!currentSession) return false;
    setStatus("Adding transcript...");
    const segment = await window.escopilot.addManualTranscript({
      sessionId: currentSession.id,
      speaker,
      language: detectLanguage(manualText),
      text: manualText.trim(),
    }) as TranscriptSegment;
    setRecentTranscript((items) => appendUniqueSegments(items, [segment]).slice(-5000));
    setManualText("");
    setStatus("Transcript added");
    return true;
    } catch (error) {
      setStatus(friendlyUiError(error, "Adding transcript"));
      return false;
    }
  }

  async function addCorrection(text: string): Promise<void> {
    const current = await sessionForCurrentMode();
    if (!current || current.status === "ended" || sessionBusy) throw new Error("Session is unavailable.");
    const correction = `转写更正：${text.trim()}`;
    const segment = await window.escopilot.addManualTranscript({
      sessionId: current.id, speaker: "unknown", language: detectLanguage(correction), text: correction,
    }) as TranscriptSegment;
    setRecentTranscript(items => appendUniqueSegments(items, [segment]).slice(-5000));
    setStatus("转写更正已添加，原始记录保留。");
  }

  async function steerMeeting(text: string): Promise<void> {
    const current = await sessionForCurrentMode();
    if (!current || current.status === "ended" || sessionBusy) throw new Error("Session is unavailable.");
    if (!recentTranscript.some(segment => segment.text.trim())) throw new Error("Add transcript first.");
    if (selectedProvider === "codex-app-server") {
      await window.escopilot.copilotQuery("manual", text.trim());
      setStatus("AI 指令已提交。");
    } else {
      if (taskRunning.current) throw new Error("AI update is running.");
      taskRunning.current = true;
      setModelTaskBusy("realtime_summary");
      try {
        const bundle = await refreshBundle();
        if (!bundle) throw new Error("Session unavailable.");
        const result = await window.escopilot.runTask({
          sessionId: current.id, mode: current.mode, taskType: "realtime_summary",
          provider: selectedProvider, allowCloudFallback: current.cloudAllowed, allowThinking: false,
          meetingGoalZh: current.meetingGoalZh, rollingSummaryZh: current.rollingSummaryZh,
          recentTranscript: bundle.recentTranscript, relevantMemory: bundle.relevantMemory, userInstruction: text.trim(),
        }) as ModelTaskResponseWithHistory;
        if (result.resultSource !== "provider" && result.resultSource !== "provider_partial") throw new Error("AI update failed.");
        setOutput(previous => mergeModelTaskOutput(previous, result, "realtime_summary"));
        if (result.summaryHistoryItem) setSummaryHistory(items => appendUniqueSummaryHistory(items, [result.summaryHistoryItem!]));
        setStatus("AI 指令已处理。");
      } finally {
        taskRunning.current = false;
        setModelTaskBusy(null);
      }
    }
  }

  async function retryTranslation(segmentId: string) {
    if (!session) return;
    const currentSession = await sessionForCurrentMode();
    if (!currentSession) return;
    setTranslationFailedIds((items) => {
      const next = new Set(items);
      next.delete(segmentId);
      return next;
    });
    try {
      await window.escopilot.retryTranscriptTranslation({ sessionId: currentSession.id, segmentId });
      setStatus("Translation retry queued");
    } catch {
      setTranslationFailedIds(items => new Set([...items, segmentId]));
      setStatus("Translation retry failed; original transcript kept.");
    }
  }

  async function chooseAudioFile() {
    const selection = await window.escopilot.chooseAudioFile() as AudioFileSelection | undefined;
    if (selection) {
      setSelectedAudioFile(selection);
      setAsrError("");
    }
  }

  async function transcribeAudioFile() {
    if (!session) return setAsrError("Create a session before transcribing audio.");
    const currentSession = await sessionForCurrentMode();
    if (!currentSession) return;
    if (mode === "court-safe") return setAsrError("Court Safe Mode uses manual transcript only.");
    if (!selectedAudioFile) return setAsrError("Choose an audio file first.");
    if (!(await confirmGroqForSensitiveSession(asrProvider))) return;

    setStatus("Transcribing audio...");
    setAsrError("");
    try {
      const result = await window.escopilot.transcribeAudioFile({
        sessionId: currentSession.id,
        filePath: selectedAudioFile.path,
        providerId: asrProvider,
        language: asrLanguage,
        speaker: asrSpeaker,
      }) as ASRFileResult;
      if (!result.segments.length) throw new Error("ASR returned no transcript.");
      setRecentTranscript((items) => appendUniqueSegments(items, result.segments).slice(-5000));
      setStatus(isGroqProvider(result.providerId) ? "ASR result from Groq" : `ASR result from ${result.providerId}`);
      if (autoAnalyzeAfterAsr) await runTask("realtime_summary");
    } catch (err) {
      setAsrError(err instanceof Error ? err.message : String(err));
      setStatus("ASR failed");
    }
  }

  async function listAudioDevices() {
    try {
      setLiveError("");
      setAudioDevices(await window.escopilot.listAudioDevices() as AudioDeviceInfo[]);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : String(err));
    }
  }

  async function startLiveCapture() {
    if (!session) return setLiveError("Create a session before starting live capture.");
    if (session.status === "ended" || sessionBusy) return setLiveError("Create a new session before starting capture.");
    const currentSession = await sessionForCurrentMode();
    if (!currentSession) return;
    if (mode === "court-safe") return setLiveError("Court Safe Mode does not allow live audio capture.");
    if (liveCapturing || ["starting", "capturing", "chunking", "transcribing", "analyzing", "stopping"].includes(liveAudioStatus)) {
      setLiveError("Live capture is already running.");
      return;
    }
    const sources: LiveAudioSource[] = [];
    if (captureSystem) sources.push("system");
    if (captureMic) sources.push("mic");
    if (!sources.length) return setLiveError("Select system audio, microphone, or both.");
    if (!(await confirmGroqForSensitiveSession(liveAsrProvider))) return;

    try {
      setLiveError("");
      setLastAsrError("");
      setLastLiveAsrResult("");
      setLiveAudioStatus("starting");
      setLiveCapturing(false);
      const statusResult = await window.escopilot.startAudioCapture({
        sessionId: currentSession.id,
        sources,
        chunkSeconds: liveChunkSeconds,
        asrProviderId: liveAsrProvider,
        language: liveLanguage,
        autoAnalyze: liveAutoAnalyze,
      }) as { status: LiveAudioStatus; capturing: boolean; queueLength: number; maxQueue: number };
      setLiveCapturing(statusResult.capturing);
      setLiveAudioStatus(statusResult.status);
      setLiveQueueLength(statusResult.queueLength);
      setLiveMaxQueue(statusResult.maxQueue);
      setStatus(statusResult.capturing ? "Live audio capture started" : "Capture not started");
    } catch (err) {
      setLiveError(friendlyLiveError(err instanceof Error ? err.message : String(err)));
      setLiveAudioStatus("idle");
      setLiveCapturing(false);
      setStatus("Recording did not start");
    }
  }

  async function stopLiveCapture() {
    try {
      const statusResult = await window.escopilot.stopAudioCapture() as { status: LiveAudioStatus; queueLength: number; maxQueue: number };
      setLiveAudioStatus(statusResult.status);
      setLiveCapturing(false);
      setLiveQueueLength(statusResult.queueLength);
      setLiveMaxQueue(statusResult.maxQueue);
      setStatus("Live audio capture stopped");
    } catch (err) {
      setLiveError(friendlyUiError(err, "Stopping capture"));
    }
  }

  async function confirmGroqForSensitiveSession(providerId: ASRProviderId): Promise<boolean> {
    if (providerId === "openai-gpt-transcribe") {
      if (!session || cloudFallbackForbidden(mode)) {
        const message = "OpenAI audio upload is disabled in private meeting modes.";
        setAsrError(message);
        setLiveError(message);
        return false;
      }
      if (openAiConsents.current.has(session.id)) return true;
      if (!window.confirm("Send this meeting's audio to OpenAI for transcription? Confirm everyone agrees. Local monthly limit: USD 100.")) return false;
      openAiConsents.current.add(session.id);
      return true;
    }
    if (!session || !requiresGroqConfirmation(mode, providerId, session.asrCloudConfirmedAt)) return true;
    const confirmed = window.confirm("This ASR provider sends audio to Groq. For sensitive conversations, consider using local ASR. Continue for this session?");
    if (!confirmed) return false;
    const updated = await window.escopilot.confirmGroqAsrForSession(session.id) as SessionRecord | undefined;
    if (updated) setSession(updated);
    return true;
  }

  async function runTask(taskType: TaskType, userInstruction?: string) {
    if (taskType === "meeting_summary") { await generateSummary(); setActiveView("summary"); return; }
    if (!session || taskRunning.current || sessionBusy) return;
    taskRunning.current = true;
    setModelTaskBusy(taskType);
    const isReplyTask = taskType === "reply_options";
    if (isReplyTask) setReplyStatus(userInstruction ? "replies.regenerating" : "replies.generating");
    setStatus(taskType === "reply_options" ? "Updating replies..." : "Updating meeting insights...");
    try {
      const syncedSession = await sessionForCurrentMode();
      if (!syncedSession) return;
      const bundle = await refreshBundle();
      if (!bundle) return;
      if (!bundle.recentTranscript.some(segment => segment.text.trim())) { setStatus("Add transcript before asking AI to update."); return; }
      const result = await window.escopilot.runTask({
        sessionId: bundle.session.id,
        mode,
        taskType,
        provider: selectedProvider,
        allowCloudFallback: syncedSession.cloudAllowed,
        allowThinking: taskType === "followup_email",
        meetingGoalZh: syncedSession.meetingGoalZh ?? defaultMeetingGoal(mode),
        rollingSummaryZh: bundle.session.rollingSummaryZh,
        recentTranscript: bundle.recentTranscript,
        relevantMemory: bundle.relevantMemory,
        userInstruction,
      }) as ModelTaskResponseWithHistory;
      setOutput((previous) => mergeModelTaskOutput(previous, result, taskType));
      if (taskType === "realtime_summary" && result.summaryHistoryItem) {
        setSummaryHistory((items) => appendUniqueSummaryHistory(items, [result.summaryHistoryItem as SummaryHistoryItem]));
      }
      if (isReplyTask) setReplyStatus(result.resultSource === "fallback" ? "replies.failed" : "replies.completed");
      setStatus(isReplyTask && userInstruction && result.resultSource === "fallback" ? "Regenerate failed; previous replies kept." : friendlyModelStatus(taskType, result));
      await loadSettings();
    } catch (err) {
      if (isReplyTask) setReplyStatus("replies.failed");
      setStatus(isReplyTask && userInstruction ? "Regenerate failed; previous replies kept." : friendlyTaskFailure(taskType, friendlyLiveError(err instanceof Error ? err.message : String(err))));
      await loadSettings();
    } finally {
      taskRunning.current = false;
      setModelTaskBusy(null);
    }
  }

  async function regenerateReplies() {
    const previousReplies = output.reply_options.slice(0, 6).map((reply, index) => `${index + 1}. ${reply.english}`).join("\n");
    const instruction = [
      "Generate a fresh alternative set of up to 6 immediately speakable English replies.",
      "Avoid repeating the same wording as the previous reply set.",
      "Keep them concise and varied across clarify, conservative, firm, progress, written confirmation, and next-step/cost/timeline/risk options where relevant.",
      previousReplies ? `Previous replies to avoid:\n${previousReplies}` : "",
    ].filter(Boolean).join("\n");
    await runTask("reply_options", instruction);
  }

  async function checkProviders() {
    setStatus("Checking providers...");
    await loadProviders();
    setProviderHealth(await window.escopilot.providerHealth() as ProviderHealthResponse);
    setStatus("Provider check complete");
  }

  async function testHomeChat() {
    setStatus("Testing Home Qwen chat...");
    const result = await window.escopilot.testHomeChat() as ModelTaskResponse;
    setOutput((previous) => mergeModelTaskOutput(previous, result, "realtime_summary"));
    setStatus(result.resultSource === "provider" || result.resultSource === "provider_partial" ? "Home Qwen chat OK" : "Home Qwen test returned fallback");
  }

  async function endCurrentSession() {
    if (!session || sessionAction.current || session.status === "ended") return;
    if (!window.confirm("Stop capture if running and generate session summary?")) return;
    sessionAction.current = true;
    setSessionBusy(true);
    setSummaryError("");
    try {
      const currentSession = await sessionForCurrentMode();
      if (!currentSession) return;
      setEndSessionStatus("ending");
      setStatus("Ending session...");
      const summary = await window.escopilot.endSession({ sessionId: currentSession.id }) as SessionSummaryRecord | null;
      if (summary && !sessionSummaryHasContent(summary)) throw new Error("Summary generation failed: empty summary result.");
      setEndSessionStatus(summary ? "complete" : "needs_transcript");
      if (summary) setSessionSummary(summary);
      resetLiveUiAfterSessionEnd();
      await refreshBundle();
      await loadSessionManagement();
      setActiveView("summary");
      setStatus(!summary ? "Session ended without transcript" : summary.resultSource === "provider" ? "Session summary complete" : `Session summary used ${summary.resultSource ?? "unknown"}`);
    } catch (err) {
      resetLiveUiAfterSessionEnd();
      setEndSessionStatus(err instanceof Error && err.message.includes("No transcript available") ? "needs_transcript" : "failed");
      const saved = await refreshBundle().catch(() => undefined);
      setStatus(saved?.session.status === "ended" ? "Session ended; summary unavailable" : "End session failed");
      setSummaryError(friendlyUiError(err, "Summary generation"));
      setActiveView("summary");
    } finally {
      sessionAction.current = false;
      setSessionBusy(false);
    }
  }

  async function generateSummary() {
    if (!session || sessionAction.current || taskRunning.current) return;
    sessionAction.current = true;
    setSessionBusy(true);
    setSummaryError("");
    setEndSessionStatus("generating");
    try {
      const current = await sessionForCurrentMode();
      if (!current) return;
      const summary = await window.escopilot.generateSessionSummary({ sessionId: current.id }) as SessionSummaryRecord;
      if (!sessionSummaryHasContent(summary)) throw new Error("Summary returned empty content.");
      setSessionSummary(summary);
      setEndSessionStatus("complete");
      await refreshBundle();
      await loadSessionManagement();
      setStatus("Session summary saved");
    } catch (error) {
      setEndSessionStatus("failed");
      setSummaryError(friendlyUiError(error, "Summary generation"));
      setStatus("Summary update failed; previous summary kept.");
    } finally {
      sessionAction.current = false;
      setSessionBusy(false);
    }
  }

  function resetLiveUiAfterSessionEnd() {
    setLiveError("");
    setLastAsrError("");
    setLastAnalysisError("");
    setLiveAudioStatus("idle");
    setLiveCapturing(false);
    setLiveQueueLength(0);
    setLiveAnalysisStatus("idle");
  }

  async function exportSummary(format: "markdown" | "txt" | "html", language: SummaryLanguage) {
    if (!session || exportBusy) return;
    setExportBusy(true);
    try {
      setExportMessage("Exporting...");
      const result = await window.escopilot.exportSessionSummary({ sessionId: session.id, format, language }) as { path: string; fallbackUsed?: boolean };
      setExportMessage(`${result.fallbackUsed ? "Exported to fallback path" : "Exported"}: ${result.path}`);
      await loadSettings();
    } catch (err) {
      setExportMessage(friendlyUiError(err, "Export"));
      await loadSettings();
    } finally {
      setExportBusy(false);
    }
  }

  async function exportTimelineCsv() {
    if (!session || exportBusy) return;
    setExportBusy(true);
    try {
      setExportMessage("Exporting timeline...");
      const result = await window.escopilot.exportTimelineCsv({ sessionId: session.id }) as { path: string; fallbackUsed?: boolean };
      setExportMessage(`Exported timeline CSV to ${result.path}`);
      await loadSettings();
    } catch (err) {
      setExportMessage(friendlyUiError(err, "Timeline export"));
      await loadSettings();
    } finally {
      setExportBusy(false);
    }
  }

  async function emergencyExportCurrentSession(language: SummaryLanguage) {
    if (!session || exportBusy) return;
    setExportBusy(true);
    try {
      setExportMessage("Running emergency export...");
      const result = await window.escopilot.emergencyExportCurrentSession({ sessionId: session.id, language }) as { path: string; fallbackUsed?: boolean };
      setExportMessage(`${result.fallbackUsed ? "Emergency export used Desktop fallback" : "Emergency export complete"}: ${result.path}`);
      await loadSettings();
    } catch (err) {
      setExportMessage(friendlyUiError(err, "Emergency export"));
      await loadSettings();
    } finally {
      setExportBusy(false);
    }
  }

  async function exportAllSessions(format: "markdown" | "txt" | "html", language: SummaryLanguage) {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      setExportMessage("Exporting all sessions...");
      const result = await window.escopilot.exportAllSessions({ format, language }) as { path: string; fallbackUsed?: boolean };
      setExportMessage(`Exported all sessions to ${result.path}`);
      await loadSettings();
    } catch (err) {
      setExportMessage(friendlyUiError(err, "Export all sessions"));
      await loadSettings();
    } finally {
      setExportBusy(false);
    }
  }

  async function openExportFolder() {
    await window.escopilot.openExportFolder();
  }

  function applyCapturePreset(preset: CapturePreset) {
    setCapturePreset(preset);
    setCaptureSystem(preset !== "in-person");
    setCaptureMic(preset !== "video-meeting");
  }

  function showCopyToast(message = "Copied reply") {
    window.clearTimeout(copyToastTimer.current);
    setCopyToast(message);
    copyToastTimer.current = window.setTimeout(() => setCopyToast(""), 2000);
  }

  function copyReply(text: string) {
    void navigator.clipboard.writeText(text).then(() => { setStatus("Copied reply"); showCopyToast(); }, () => showCopyToast("Copy failed. Select the reply text and copy manually."));
  }

  function copyAllReplies() {
    const lines = output.reply_options.map((reply) => reply.english);
    void navigator.clipboard.writeText(lines.join("\n")).then(() => showCopyToast("Copied all AI replies"), () => showCopyToast("Copy failed. Select the reply text and copy manually."));
  }

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (activeView !== "live" || !event.altKey || event.ctrlKey || event.metaKey) return;
      const safeReplyByKey: Record<string, ReplyOption | undefined> = {
        r: PERMANENT_SAFE_REPLIES[0],
        s: PERMANENT_SAFE_REPLIES[1],
        w: PERMANENT_SAFE_REPLIES[2],
        n: PERMANENT_SAFE_REPLIES[3],
      };
      const key = event.key.toLowerCase();
      const reply = /^[1-6]$/.test(event.key) ? output.reply_options[Number(event.key) - 1] : safeReplyByKey[key];
      if (!reply) return;
      event.preventDefault();
      copyReply(reply.english);
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [activeView, output.reply_options]);

  function copyActionItems() {
    if (!sessionSummary) return;
    const lines = sessionSummary.actionItems.map((item) => `- ${item.action_en ?? item.action_zh}${item.due_date ? ` (due ${item.due_date})` : ""}`);
    void navigator.clipboard.writeText(lines.join("\n"));
  }

  function resetLiveLayoutSettings() {
    localStorage.removeItem(LIVE_LAYOUT_STORAGE_KEY);
    window.dispatchEvent(new Event("escopilot:reset-live-layout"));
    setSettingsMessage("Live layout reset.");
    setStatus("Live layout reset");
  }

  const shared = {
    asrSetupHint: !settingsSnapshot || mode === "court-safe" ? "" : isGroqProvider(liveAsrProvider) && !settingsSnapshot.diagnostics.groqAsr.apiKeyExists
      ? "Groq key missing. Add a key in Provider Setup."
      : liveAsrProvider === "openai-gpt-transcribe" && !settingsSnapshot.diagnostics.openAiAudioConfigured ? "OpenAI key missing. Configure OPENAI_API_KEY or choose Groq." : "",
    mode, session, status, selectedProvider, output, summaryHistory, recentTranscript, localAsrEnabled,
    capturePreset, captureSystem, captureMic, liveAsrProvider, liveLanguage, liveChunkSeconds,
    liveAutoAnalyze, liveAudioStatus, liveCapturing, liveQueueLength, liveMaxQueue, audioLevels,
    lastLiveAsrResult, lastAsrStatus, lastAsrProviderModel, lastAsrAt, lastAsrError,
    lastAnalysisAt, lastAnalysisError, livePipelineEvents, liveError, liveAnalysisStatus, lastChunkText, lastTranscriptSource,
    lastResultSource, audioDetailsOpen, manualText, speaker, largeTextMode, showTranslations, translationFailedIds,
    replyStatus, copilotSnapshot, sessionBusy, modelTaskBusy, onSession: adoptSession, onNewSession: () => createSession(mode),
  };

  return (
    <main className={`app-frame app-density-compact ${sidebarCollapsed ? "nav-collapsed" : ""}`}>
      <Navigation
        activeView={activeView}
        setActiveView={setActiveView}
        collapsed={sidebarCollapsed}
        setCollapsed={setSidebarCollapsed}
        session={session}
        status={status}
        selectedProvider={selectedProvider}
        liveAsrProvider={liveAsrProvider}
      />
      <section className="workspace">
        <div hidden={activeView !== "writing"} className="writing-host"><WritingView active={activeView === "writing"} sessionId={session?.id} provider={selectedProvider} /></div>
        {activeView === "live" ? (
          <LiveMeetingView
            {...shared}
            setMode={changeMode}
            applyCapturePreset={applyCapturePreset}
            setLiveAsrProvider={provider => {
              setLiveAsrProvider(provider);
              if (mode === "general") localStorage.setItem("meetingAsr", provider);
            }}
            startLiveCapture={startLiveCapture}
            stopLiveCapture={stopLiveCapture}
            endCurrentSession={endCurrentSession}
            setAudioDetailsOpen={setAudioDetailsOpen}
            setCaptureSystem={setCaptureSystem}
            setCaptureMic={setCaptureMic}
            setLiveChunkSeconds={setLiveChunkSeconds}
            setLiveLanguage={setLiveLanguage}
            setLiveAutoAnalyze={setLiveAutoAnalyze}
            setManualText={setManualText}
            setSpeaker={setSpeaker}
            setShowTranslations={setShowTranslations}
            addTranscript={addTranscript}
            addCorrection={addCorrection}
            steerMeeting={steerMeeting}
            retryTranslation={retryTranslation}
            runTask={runTask}
            regenerateReplies={regenerateReplies}
            copyAllReplies={copyAllReplies}
            copyReply={copyReply}
            setLargeTextMode={setLargeTextMode}
            openSettings={() => setActiveView("settings")}
          />
        ) : null}
        {activeView === "summary" ? (
          <SummaryView
            session={session}
            savedSessions={sessionManagement?.sessions ?? []}
            openSession={openManagedSession}
            sessionBusy={sessionBusy || Boolean(modelTaskBusy)}
            exportBusy={exportBusy}
            summaryError={summaryError}
            sessionSummary={sessionSummary}
            summaryHistory={summaryHistory}
            recentTranscript={recentTranscript}
            endSessionStatus={endSessionStatus}
            exportMessage={exportMessage}
            generateSummary={generateSummary}
            exportSummary={exportSummary}
            exportTimelineCsv={exportTimelineCsv}
            emergencyExportCurrentSession={emergencyExportCurrentSession}
            exportAllSessions={exportAllSessions}
            openExportFolder={openExportFolder}
          />
        ) : null}
        {activeView === "settings" ? (
          <SettingsView
            copilotSnapshot={copilotSnapshot}
            mode={mode}
            policy={{
              sensitivity: policy.sensitivity,
              asr: policy.asr,
              llm: policy.llm,
              cloud: policy.cloud,
            }}
            selectedProvider={selectedProvider}
            setSelectedProvider={(provider) => void chooseModelProvider(provider)}
            providerOptions={providerOptions}
            mockEnabled={mockEnabled}
            localAsrEnabled={localAsrEnabled}
            providerHealth={providerHealth}
            checkProviders={() => runDiagnosticAction("Checking providers", checkProviders)}
            testHomeChat={() => runDiagnosticAction("Testing Home Qwen", testHomeChat)}
            selectedAudioFile={selectedAudioFile}
            chooseAudioFile={() => runDiagnosticAction("Selecting audio file", chooseAudioFile)}
            asrProvider={asrProvider}
            setAsrProvider={setAsrProvider}
            asrLanguage={asrLanguage}
            setAsrLanguage={setAsrLanguage}
            asrSpeaker={asrSpeaker}
            setAsrSpeaker={setAsrSpeaker}
            autoAnalyzeAfterAsr={autoAnalyzeAfterAsr}
            setAutoAnalyzeAfterAsr={setAutoAnalyzeAfterAsr}
            transcribeAudioFile={transcribeAudioFile}
            asrError={asrError}
            listAudioDevices={() => runDiagnosticAction("Checking audio devices", listAudioDevices)}
            audioDevices={audioDevices}
            liveAudioStatus={liveAudioStatus}
            liveCapturing={liveCapturing}
            liveQueueLength={liveQueueLength}
            liveMaxQueue={liveMaxQueue}
            liveAnalysisStatus={liveAnalysisStatus}
            lastChunkText={lastChunkText}
            lastAsrStatus={lastAsrStatus}
            lastLiveAsrResult={lastLiveAsrResult}
            lastAsrProviderModel={lastAsrProviderModel}
            lastAsrAt={lastAsrAt}
            lastAsrError={lastAsrError}
            lastAnalysisAt={lastAnalysisAt}
            lastAnalysisError={lastAnalysisError}
            lastTranscriptSource={lastTranscriptSource}
            lastResultSource={lastResultSource}
            liveError={liveError}
            livePipelineEvents={livePipelineEvents}
            settingsSnapshot={settingsSnapshot}
            settingsDraft={settingsDraft}
            setSettingsDraft={editSettingsDraft}
            saveSettings={saveSettings}
            settingsSaving={settingsSaving}
            settingsHaveChanges={settingsHaveChanges}
            diagnosticBusy={diagnosticBusy}
            settingsMessage={settingsMessage}
            reloadSettings={() => {
              if (settingsDirty.current && !window.confirm("Discard unsaved provider and audio settings?")) return Promise.resolve();
              return runDiagnosticAction("Reloading settings", () => loadSettings(true));
            }}
            openDataFolder={() => runDiagnosticAction("Opening data folder", () => window.escopilot.openDataFolder())}
            openLogsFolder={() => runDiagnosticAction("Opening logs folder", () => window.escopilot.openLogsFolder())}
            openExportFolder={openExportFolder}
            sessionManagement={sessionManagement}
            selectedManagedSessionId={selectedManagedSessionId}
            setSelectedManagedSessionId={setSelectedManagedSessionId}
            reloadSessionManagement={() => runDiagnosticAction("Refreshing sessions", loadSessionManagement)}
            openManagedSession={openManagedSession}
            deleteManagedSession={(id) => runDiagnosticAction("Deleting session", () => deleteManagedSession(id))}
            deleteAllSessions={() => runDiagnosticAction("Deleting sessions", deleteAllSessions)}
            exportManagedSession={(id) => runDiagnosticAction("Exporting session", () => exportManagedSession(id))}
            copyDiagnosticSummary={() => runDiagnosticAction("Copying diagnostics", copyDiagnosticSummary)}
            runReadinessCheck={() => runDiagnosticAction("Checking meeting readiness", runReadinessCheck)}
            readinessResult={readinessResult}
            diagnosticSummary={diagnosticSummary}
            resetLiveLayoutSettings={resetLiveLayoutSettings}
          />
        ) : null}
      </section>
      {copyToast ? <div className="copy-toast" role="status" aria-live="polite">{copyToast}</div> : null}
    </main>
  );
}

function Navigation({ activeView, setActiveView, collapsed, setCollapsed, session, status, selectedProvider, liveAsrProvider }: {
  activeView: ViewId;
  setActiveView: (view: ViewId) => void;
  collapsed: boolean;
  setCollapsed: (value: boolean) => void;
  session: SessionRecord | null;
  status: string;
  selectedProvider: LLMProviderId;
  liveAsrProvider: ASRProviderId;
}) {
  const navItems: Array<{ id: ViewId; label: string; short: string }> = [
    { id: "live", label: "Live", short: "L" },
    { id: "summary", label: "Summary", short: "S" },
    { id: "writing", label: "写作", short: "W" },
    { id: "settings", label: "Settings", short: "D" },
  ];
  return (
    <aside className={`nav-shell ${collapsed ? "collapsed" : ""}`}>
      <div className="brand-block">
        <h1 title="Emily&Steve">{collapsed ? "E&S" : "E&S Copilot"}</h1>
        {!collapsed ? <p>{session?.title ?? "No active session"}</p> : null}
        <button className="nav-collapse-button" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
          {collapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}
        </button>
      </div>
      <nav className="nav-list">
        {navItems.map((item) => (
          <button className={activeView === item.id ? "active" : ""} onClick={() => setActiveView(item.id)} title={item.label} aria-current={activeView === item.id ? "page" : undefined} aria-label={item.label} key={item.id}>
            <span className="nav-short" aria-hidden="true">{item.id === "live" ? <Activity size={16} /> : item.id === "summary" ? <FileText size={16} /> : item.id === "writing" ? <PenLine size={16} /> : <Settings size={16} />}</span>
            <span className="nav-label">{item.label}</span>
          </button>
        ))}
      </nav>
      <div className="nav-status">
        <div>
          <span>Session status</span>
          <strong>{sessionStatusLabel(session?.status)}</strong>
          <small className="nav-feedback" title={status}>{status}</small>
        </div>
        <div>
          <span>LLM</span>
          <strong>{shortProviderLabel(selectedProvider)}</strong>
        </div>
        <div>
          <span>ASR</span>
          <strong>{session?.mode === "court-safe" ? "Disabled (Court Safe)" : shortAsrLabel(liveAsrProvider)}</strong>
        </div>
      </div>
    </aside>
  );
}

function LiveMeetingView(props: {
  asrSetupHint: string;
  sessionBusy: boolean;
  modelTaskBusy: TaskType | null;
  copilotSnapshot?: CopilotSnapshot;
  onSession: (session: SessionRecord) => void;
  onNewSession: () => Promise<void>;
  mode: ESCopilotMode;
  session: SessionRecord | null;
  status: string;
  selectedProvider: LLMProviderId;
  output: ModelTaskResponse;
  summaryHistory: SummaryHistoryItem[];
  recentTranscript: TranscriptSegment[];
  localAsrEnabled: boolean;
  capturePreset: CapturePreset;
  captureSystem: boolean;
  captureMic: boolean;
  liveAsrProvider: ASRProviderId;
  liveLanguage: ASRLanguage;
  liveChunkSeconds: number;
  liveAutoAnalyze: boolean;
  liveAudioStatus: LiveAudioStatus;
  liveCapturing: boolean;
  liveQueueLength: number;
  liveMaxQueue: number;
  audioLevels: Record<LiveAudioSource, { rms: number; peak: number }>;
  lastLiveAsrResult: string;
  lastAsrStatus: string;
  lastAsrProviderModel: string;
  lastAsrAt: string;
  lastAsrError: string;
  lastAnalysisAt: string;
  lastAnalysisError: string;
  livePipelineEvents: LivePipelineEvent[];
  liveError: string;
  liveAnalysisStatus: string;
  lastChunkText: string;
  lastTranscriptSource: string;
  lastResultSource: string;
  audioDetailsOpen: boolean;
  manualText: string;
  speaker: Speaker;
  largeTextMode: boolean;
  showTranslations: boolean;
  translationFailedIds: Set<string>;
  replyStatus: ReplyStatus;
  setMode: (mode: ESCopilotMode) => void | Promise<void>;
  applyCapturePreset: (preset: CapturePreset) => void;
  setLiveAsrProvider: (provider: ASRProviderId) => void;
  startLiveCapture: () => Promise<void>;
  stopLiveCapture: () => Promise<void>;
  endCurrentSession: () => Promise<void>;
  setAudioDetailsOpen: (open: boolean) => void;
  setCaptureSystem: (value: boolean) => void;
  setCaptureMic: (value: boolean) => void;
  setLiveChunkSeconds: (value: number) => void;
  setLiveLanguage: (value: ASRLanguage) => void;
  setLiveAutoAnalyze: (value: boolean) => void;
  setManualText: (value: string) => void;
  setSpeaker: (speaker: Speaker) => void;
  setShowTranslations: (value: boolean) => void;
  addTranscript: () => Promise<boolean>;
  addCorrection: (text: string) => Promise<void>;
  steerMeeting: (text: string) => Promise<void>;
  retryTranslation: (segmentId: string) => Promise<void>;
  runTask: (task: TaskType, userInstruction?: string) => Promise<void>;
  regenerateReplies: () => Promise<void>;
  copyAllReplies: () => void;
  copyReply: (text: string) => void;
  setLargeTextMode: (updater: (value: boolean) => boolean) => void;
  openSettings: () => void;
}) {
  const liveViewRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLElement | null>(null);
  const [liveLayout, setLiveLayout] = useState<LiveLayoutState>(() => loadLiveLayout());
  const rowPreference = useRef(liveLayout);
  const hasReplies = props.output.reply_options.length > 0;
  const resizeCleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => resizeCleanup.current?.(), []);

  useEffect(() => {
    let lastWidth = 0;
    let lastHeight = 0;
    const syncToAvailableSize = () => {
      const width = gridRef.current?.clientWidth ?? 0;
      if (!width) return;
      const height = liveViewRef.current?.clientHeight ?? 0;
      if (width === lastWidth && height === lastHeight) return;
      lastWidth = width; lastHeight = height;
      const courtWarningHeight = liveViewRef.current?.querySelector(".warning-card.compact")?.getBoundingClientRect().height ?? 0;
      const available = height - 56 - 8 - 24 - (courtWarningHeight ? courtWarningHeight + 8 : 0);
      setLiveLayout((layout) => {
        const fitted = normalizeRowLayout({ ...normalizeColumnLayout(layout, width), mainAreaHeight: rowPreference.current.mainAreaHeight, replyDockHeight: rowPreference.current.replyDockHeight }, available);
        return hasReplies ? fitted : { ...fitted, mainAreaHeight: Math.max(320, available - 140), replyDockHeight: 140 };
      });
    };
    const observer = new ResizeObserver(syncToAvailableSize);
    if (gridRef.current) observer.observe(gridRef.current);
    if (liveViewRef.current) observer.observe(liveViewRef.current);
    syncToAvailableSize();
    const resetLayout = () => { rowPreference.current = DEFAULT_LIVE_LAYOUT; lastWidth = 0; lastHeight = 0; setLiveLayout(DEFAULT_LIVE_LAYOUT); requestAnimationFrame(syncToAvailableSize); };
    window.addEventListener("escopilot:reset-live-layout", resetLayout);
    return () => {
      observer.disconnect();
      window.removeEventListener("escopilot:reset-live-layout", resetLayout);
    };
  }, [props.mode, hasReplies]);

  useEffect(() => {
    saveLiveLayout({ ...liveLayout, mainAreaHeight: rowPreference.current.mainAreaHeight, replyDockHeight: rowPreference.current.replyDockHeight });
  }, [liveLayout]);

  const liveStyle = {
    "--live-main-height": `${liveLayout.mainAreaHeight}px`,
    "--reply-dock-height": `${liveLayout.replyDockHeight}px`,
  } as CSSProperties;
  const gridStyle = {
    "--transcript-width": `${liveLayout.transcriptWidth}px`,
    "--current-meaning-width": `${liveLayout.currentMeaningWidth}px`,
    "--risk-width": `${liveLayout.riskWidth}px`,
  } as CSSProperties;

  function startColumnResize(splitter: "transcript-current" | "current-risk", event: ReactPointerEvent<HTMLDivElement>) {
    resizeCleanup.current?.();
    event.preventDefault();
    const startX = event.clientX;
    const start = liveLayout;
    const gridWidth = gridRef.current?.clientWidth ?? 0;
    const onMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      setLiveLayout(() => {
        if (splitter === "transcript-current") {
          const boundedDelta = clamp(delta, LIVE_LAYOUT_MIN.transcriptWidth - start.transcriptWidth, start.currentMeaningWidth - LIVE_LAYOUT_MIN.currentMeaningWidth);
          const transcriptWidth = start.transcriptWidth + boundedDelta;
          const currentMeaningWidth = start.currentMeaningWidth - boundedDelta;
          return normalizeColumnLayout({ ...start, transcriptWidth, currentMeaningWidth }, gridWidth);
        }
        const boundedDelta = clamp(delta, LIVE_LAYOUT_MIN.currentMeaningWidth - start.currentMeaningWidth, start.riskWidth - LIVE_LAYOUT_MIN.riskWidth);
        const currentMeaningWidth = start.currentMeaningWidth + boundedDelta;
        const riskWidth = start.riskWidth - boundedDelta;
        return normalizeColumnLayout({ ...start, currentMeaningWidth, riskWidth }, gridWidth);
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      resizeCleanup.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    resizeCleanup.current = onUp;
  }

  function startRowResize(event: ReactPointerEvent<HTMLDivElement>) {
    resizeCleanup.current?.();
    event.preventDefault();
    const startY = event.clientY;
    const start = liveLayout;
    const availableHeight = start.mainAreaHeight + start.replyDockHeight;
    const onMove = (moveEvent: PointerEvent) => {
      const delta = clamp(moveEvent.clientY - startY, LIVE_LAYOUT_MIN.mainAreaHeight - start.mainAreaHeight, start.replyDockHeight - LIVE_LAYOUT_MIN.replyDockHeight);
      setLiveLayout((layout) => {
        const next = normalizeRowLayout({
        ...layout,
        mainAreaHeight: start.mainAreaHeight + delta,
        replyDockHeight: start.replyDockHeight - delta,
        }, availableHeight);
        rowPreference.current = next;
        return next;
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      resizeCleanup.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    resizeCleanup.current = onUp;
  }

  return (
    <div className={`live-view live-view-resizable ${props.mode === "court-safe" ? "court-safe-live" : ""}`} style={liveStyle} ref={liveViewRef}>
      <AudioControlBar {...props} />
      {props.mode === "court-safe" ? <section className="warning-card compact">Court Safe Mode: audio capture and ASR are disabled. Manual transcript only.</section> : null}
      <section className="meeting-grid meeting-grid-resizable" style={gridStyle} ref={gridRef}>
        <TranscriptPanel
          key={`transcript-${props.session?.id ?? "none"}`}
          recentTranscript={props.recentTranscript}
          disabled={!props.session || props.sessionBusy || props.session.status === "ended"}
          manualText={props.manualText}
          speaker={props.speaker}
          showTranslations={props.showTranslations}
          translationFailedIds={props.translationFailedIds}
          setManualText={props.setManualText}
          setSpeaker={props.setSpeaker}
          setShowTranslations={props.setShowTranslations}
          addTranscript={props.addTranscript}
          addCorrection={props.addCorrection}
          steerMeeting={props.steerMeeting}
          retryTranslation={props.retryTranslation}
        />
        <ResizeHandle orientation="vertical" label="Resize transcript and current meaning" value={liveLayout.transcriptWidth} onStep={delta => setLiveLayout(layout => normalizeColumnLayout({ ...layout, transcriptWidth: layout.transcriptWidth + delta, currentMeaningWidth: layout.currentMeaningWidth - delta }, gridRef.current?.clientWidth ?? 0))} onPointerDown={(event) => startColumnResize("transcript-current", event)} />
        <SummaryPanel key={`meaning-${props.session?.id ?? "none"}`} summaryHistory={props.summaryHistory} output={props.output} selectedProvider={props.selectedProvider} runTask={props.runTask} busy={Boolean(props.modelTaskBusy) || props.sessionBusy} hasTranscript={props.recentTranscript.length > 0} />
        <ResizeHandle orientation="vertical" label="Resize current meaning and risk" value={liveLayout.currentMeaningWidth} onStep={delta => setLiveLayout(layout => normalizeColumnLayout({ ...layout, currentMeaningWidth: layout.currentMeaningWidth + delta, riskWidth: layout.riskWidth - delta }, gridRef.current?.clientWidth ?? 0))} onPointerDown={(event) => startColumnResize("current-risk", event)} />
        <RiskPanel output={props.output} runTask={props.runTask} busy={Boolean(props.modelTaskBusy) || props.sessionBusy} hasTranscript={props.recentTranscript.length > 0} />
      </section>
      <ResizeHandle orientation="horizontal" label="Resize work area and replies" value={liveLayout.mainAreaHeight} onStep={delta => setLiveLayout(layout => {
        const next = normalizeRowLayout({ ...layout, mainAreaHeight: layout.mainAreaHeight + delta, replyDockHeight: layout.replyDockHeight - delta }, layout.mainAreaHeight + layout.replyDockHeight);
        rowPreference.current = next; return next;
      })} onPointerDown={startRowResize} />
      <ReplyDock
        output={props.output}
        largeTextMode={props.largeTextMode}
        copyAllReplies={props.copyAllReplies}
        copyReply={props.copyReply}
        setLargeTextMode={props.setLargeTextMode}
        runTask={props.runTask}
        regenerateReplies={props.regenerateReplies}
        replyStatus={props.replyStatus}
        busy={Boolean(props.modelTaskBusy) || props.sessionBusy}
        hasTranscript={props.recentTranscript.length > 0}
        message={/failed|timeout|timed out|Add transcript/i.test(props.status) ? props.status : ""}
      />
    </div>
  );
}

function ResizeHandle({ orientation, label, value, onStep, onPointerDown }: { orientation: "vertical" | "horizontal"; label: string; value: number; onStep: (delta: number) => void; onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void }) {
  return <div className={`resize-handle resize-handle-${orientation}`} aria-label={label} aria-orientation={orientation} aria-valuenow={Math.round(value)} title={label} tabIndex={0} role="separator" onPointerDown={onPointerDown} onKeyDown={event => {
    const negative = orientation === "vertical" ? "ArrowLeft" : "ArrowUp";
    const positive = orientation === "vertical" ? "ArrowRight" : "ArrowDown";
    if (event.key === negative || event.key === positive) { event.preventDefault(); onStep(event.key === negative ? -24 : 24); }
  }} />;
}

function AudioControlBar(props: {
  asrSetupHint: string;
  sessionBusy: boolean;
  copilotSnapshot?: CopilotSnapshot;
  selectedProvider: LLMProviderId;
  onSession: (session: SessionRecord) => void;
  onNewSession: () => Promise<void>;
  mode: ESCopilotMode;
  session: SessionRecord | null;
  status: string;
  localAsrEnabled: boolean;
  capturePreset: CapturePreset;
  captureSystem: boolean;
  captureMic: boolean;
  liveAsrProvider: ASRProviderId;
  liveLanguage: ASRLanguage;
  liveChunkSeconds: number;
  liveAutoAnalyze: boolean;
  liveAudioStatus: LiveAudioStatus;
  liveCapturing: boolean;
  liveQueueLength: number;
  liveMaxQueue: number;
  audioLevels: Record<LiveAudioSource, { rms: number; peak: number }>;
  lastLiveAsrResult: string;
  lastAsrStatus: string;
  lastAsrProviderModel: string;
  lastAsrAt: string;
  lastAsrError: string;
  lastAnalysisAt: string;
  lastAnalysisError: string;
  liveError: string;
  liveAnalysisStatus: string;
  lastChunkText: string;
  lastTranscriptSource: string;
  lastResultSource: string;
  audioDetailsOpen: boolean;
  setMode: (mode: ESCopilotMode) => void | Promise<void>;
  applyCapturePreset: (preset: CapturePreset) => void;
  setLiveAsrProvider: (provider: ASRProviderId) => void;
  startLiveCapture: () => Promise<void>;
  stopLiveCapture: () => Promise<void>;
  endCurrentSession: () => Promise<void>;
  setAudioDetailsOpen: (open: boolean) => void;
  setCaptureSystem: (value: boolean) => void;
  setCaptureMic: (value: boolean) => void;
  setLiveChunkSeconds: (value: number) => void;
  setLiveLanguage: (value: ASRLanguage) => void;
  setLiveAutoAnalyze: (value: boolean) => void;
  openSettings: () => void;
}) {
  const [copilotOpen, setCopilotOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const audioButtonRef = useRef<HTMLButtonElement>(null);
  const copilotButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!props.audioDetailsOpen && !copilotOpen) return;
    const trigger = props.audioDetailsOpen ? audioButtonRef.current : copilotButtonRef.current;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); props.setAudioDetailsOpen(false); setCopilotOpen(false); trigger?.focus(); }
      if (event.key === "Tab") {
        const controls = popoverRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)");
        const first = controls?.[0], last = controls?.[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    const handleOutside = (event: PointerEvent) => {
      if (popoverRef.current?.contains(event.target as Node) || trigger?.contains(event.target as Node)) return;
      props.setAudioDetailsOpen(false); setCopilotOpen(false);
    };
    popoverRef.current?.querySelector<HTMLElement>("button, select, input")?.focus();
    window.addEventListener("keydown", handleKey);
    window.addEventListener("pointerdown", handleOutside);
    return () => { window.removeEventListener("keydown", handleKey); window.removeEventListener("pointerdown", handleOutside); };
  }, [props.audioDetailsOpen, copilotOpen]);
  const captureBusyStatus = ["starting", "capturing", "chunking", "transcribing", "stopping"].includes(props.liveAudioStatus);
  const ended = props.session?.status === "ended";
  const startDisabled = !props.session || props.sessionBusy || (!ended && props.mode === "court-safe") || props.liveCapturing || captureBusyStatus;
  const stopDisabled = !props.liveCapturing && !captureBusyStatus;
  const hasPipelineWarning = Boolean(props.liveError || props.lastAsrError || props.lastAnalysisError || props.liveQueueLength >= props.liveMaxQueue || props.liveAudioStatus === "error");
  const displayStatus = props.sessionBusy ? "Saving session..." : ended ? "Session ended" : liveDisplayStatus(props.liveAudioStatus, props.liveAnalysisStatus, props.liveCapturing);
  const lastHeard = props.lastLiveAsrResult ? shortenText(props.lastLiveAsrResult, 100) : "Waiting for speech.";
  const warning = ended ? "" : props.asrSetupHint || (hasPipelineWarning ? props.liveError || props.lastAsrError || props.lastAnalysisError || "Check meeting diagnostics." : "");
  return (
    <section className="live-control-bar">
      <div className="meeting-identity">
        <strong>{props.mode === "general" ? "Auto context" : formatModeLabel(props.mode)}</strong>
        <span title={props.session?.title}>{props.session?.title ?? "No session"}</span>
      </div>
      <div className="meeting-status">
        <div className="meeting-status-line">
          <i className={`capture-pulse status-dot-${statusDotState(props.liveAudioStatus, props.liveAnalysisStatus, props.liveCapturing)}`} />
          <strong>{displayStatus}</strong>
          <span>Provider: {shortProviderLabel(props.selectedProvider)}</span>
        </div>
        {warning
          ? <button className="meeting-warning-link" title={warning + " Open Settings"} onClick={props.openSettings}>{warning}</button>
          : <p>Last heard: <span>{lastHeard}</span></p>}
      </div>
      <div className="meeting-actions">
        <div className="tiny-meters">
          <MiniMeter label="system" level={props.audioLevels.system.rms} enabled={props.captureSystem} />
          <MiniMeter label="mic" level={props.audioLevels.mic.rms} enabled={props.captureMic} />
        </div>
        <button className="start-button" onClick={() => void (ended ? props.onNewSession() : props.startLiveCapture())} disabled={startDisabled}>{ended ? "New session" : "Start"}</button>
        <button className="secondary-button" onClick={() => void props.stopLiveCapture()} disabled={stopDisabled}>Stop</button>
        <button className="danger-button" onClick={() => void props.endCurrentSession()} disabled={!props.session || props.sessionBusy || ended}>{props.sessionBusy ? "Saving..." : "End Session"}</button>
        {!ended ? <button className="secondary-button icon-button" title="New session" aria-label="New session" onClick={() => void props.onNewSession()} disabled={props.liveCapturing || captureBusyStatus || props.sessionBusy || props.liveQueueLength > 0}><Plus size={16} /></button> : null}
        <button className="secondary-button" ref={copilotButtonRef} aria-expanded={copilotOpen} onClick={() => { props.setAudioDetailsOpen(false); setCopilotOpen(!copilotOpen); }}>Copilot</button>
        {copilotOpen && <div className="copilot-popover" ref={popoverRef} role="dialog" aria-label="Meeting copilot">
          <button className="popover-close icon-button secondary-button" aria-label="Close meeting copilot" onClick={() => { setCopilotOpen(false); copilotButtonRef.current?.focus(); }}><X size={16} /></button>
          <CopilotControls snapshot={props.copilotSnapshot} session={props.session} onSession={props.onSession} onNewSession={props.onNewSession} />
        </div>}
        <button className="details-toggle icon-button" ref={audioButtonRef} aria-expanded={props.audioDetailsOpen} onClick={() => { setCopilotOpen(false); props.setAudioDetailsOpen(!props.audioDetailsOpen); }} title="Audio details" aria-label="Audio details"><Settings size={16} /></button>
        {props.audioDetailsOpen ? (
          <div className="audio-details" ref={popoverRef} role="dialog" aria-label="Audio details">
            <button className="popover-close icon-button secondary-button" aria-label="Close audio details" onClick={() => { props.setAudioDetailsOpen(false); audioButtonRef.current?.focus(); }}><X size={16} /></button>
            <label>Meeting / privacy mode
              <select value={props.mode} disabled={props.liveCapturing || props.sessionBusy || ended} onChange={async (event) => { await props.setMode(event.target.value as ESCopilotMode); }}>
                {MODES.map((item) => <option key={item} value={item}>{formatModeLabel(item)}</option>)}
              </select>
            </label>
            <label>Capture preset
              <select value={props.capturePreset} onChange={(event) => props.applyCapturePreset(event.target.value as CapturePreset)} disabled={props.mode === "court-safe" || props.liveCapturing || props.sessionBusy}>
                <option value="video-meeting">Video meeting</option>
                <option value="in-person">In-person</option>
                <option value="both">Both</option>
              </select>
            </label>
            <ASRProviderSelect value={props.liveAsrProvider} localAsrEnabled={props.localAsrEnabled} onChange={props.setLiveAsrProvider} disabled={props.mode === "court-safe" || props.liveCapturing || props.sessionBusy} />
            <LanguageSelect value={props.liveLanguage} onChange={props.setLiveLanguage} disabled={props.liveCapturing || props.sessionBusy} />
            <label className="checkbox-label"><input type="checkbox" disabled={props.mode === "court-safe" || props.liveCapturing || props.sessionBusy} checked={props.captureSystem} onChange={(event) => props.setCaptureSystem(event.target.checked)} /> System audio</label>
            <label className="checkbox-label"><input type="checkbox" disabled={props.mode === "court-safe" || props.liveCapturing || props.sessionBusy} checked={props.captureMic} onChange={(event) => props.setCaptureMic(event.target.checked)} /> Microphone</label>
            <label>Chunk seconds<input className="number-input" disabled={props.liveCapturing || props.sessionBusy} type="number" min={3} max={60} value={props.liveChunkSeconds} onChange={(event) => props.setLiveChunkSeconds(Number(event.target.value) || 8)} /></label>
            <label className="checkbox-label"><input type="checkbox" disabled={props.liveCapturing || props.sessionBusy} checked={props.liveAutoAnalyze} onChange={(event) => props.setLiveAutoAnalyze(event.target.checked)} /> Auto analyze</label>
            <span>Queue: <b>{props.liveQueueLength}/{props.liveMaxQueue}</b></span>
            <span>Last chunk: <b>{props.lastChunkText}</b></span>
            <span>Last chunk time: <b>{props.lastAsrAt ? formatClock(props.lastAsrAt) : "none"}</b></span>
            <span>Last ASR: <b>{props.lastAsrStatus}</b></span>
            <span>ASR provider/model: <b>{props.lastAsrProviderModel || props.liveAsrProvider}</b></span>
            <span>Debug status: <b>{props.liveAudioStatus} / {props.liveAnalysisStatus}</b></span>
            <span>Transcript: <b>{props.lastTranscriptSource}</b></span>
            <span>Result: <b>{props.lastResultSource}</b></span>
            <span>Last ASR preview: <b>{props.lastLiveAsrResult || "none"}</b></span>
            <span>Last analysis: <b>{props.lastAnalysisAt ? formatClock(props.lastAnalysisAt) : "none"}</b></span>
            <button className="secondary-button" onClick={props.openSettings}>Open diagnostics</button>
            {props.lastAsrError ? <span className="error-text">ASR error: {props.lastAsrError}</span> : null}
            {props.lastAnalysisError ? <span className="error-text">Analysis error: {props.lastAnalysisError}</span> : null}
            {props.liveError ? <span className="error-text">{props.liveError}</span> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function TranscriptPanel({ recentTranscript, manualText, speaker, showTranslations, translationFailedIds, disabled, setManualText, setSpeaker, setShowTranslations, addTranscript, addCorrection, steerMeeting, retryTranslation }: {
  recentTranscript: TranscriptSegment[];
  manualText: string;
  speaker: Speaker;
  showTranslations: boolean;
  translationFailedIds: Set<string>;
  disabled: boolean;
  setManualText: (value: string) => void;
  setSpeaker: (speaker: Speaker) => void;
  setShowTranslations: (value: boolean) => void;
  addTranscript: () => Promise<boolean>;
  addCorrection: (text: string) => Promise<void>;
  steerMeeting: (text: string) => Promise<void>;
  retryTranslation: (segmentId: string) => Promise<void>;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const following = useRef(true);
  const userScrollUntil = useRef(0);
  const [pauseScroll, setPauseScroll] = useState(false);
  const [newTranscriptWaiting, setNewTranscriptWaiting] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [manualError, setManualError] = useState("");
  const [guidance, setGuidance] = useState("");
  const [guidanceBusy, setGuidanceBusy] = useState(false);
  const [guidanceMessage, setGuidanceMessage] = useState("");
  const sending = useRef(false);
  async function submitGuidance(action: "correction" | "steer") {
    const text = guidance.trim();
    if (!text || disabled || sending.current) return;
    sending.current = true;
    setGuidanceBusy(true);
    setGuidanceMessage("");
    try {
      if (action === "correction") await addCorrection(text);
      else await steerMeeting(text);
      setGuidance("");
      setGuidanceMessage(action === "correction" ? "已添加更正；原文保留。" : "AI 指令已提交。");
    } catch {
      setGuidanceMessage("提交失败，请确认会话仍在进行并重试。");
    } finally { sending.current = false; setGuidanceBusy(false); }
  }
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const newestId = recentTranscript.at(-1)?.id;
  const scrollSignal = recentTranscript.map((seg) => `${seg.id}:${seg.zhTranslation ?? ""}`).join("|");

  useEffect(() => {
    if (!recentTranscript.length) return;
    if (!pauseScroll && following.current) {
      const frame = requestAnimationFrame(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "auto" });
        setNewTranscriptWaiting(false);
      });
      return () => cancelAnimationFrame(frame);
    }
    setNewTranscriptWaiting(true);
  }, [recentTranscript.length, newestId, scrollSignal, pauseScroll, showTranslations]);

  useEffect(() => { if (manualOpen) inputRef.current?.focus(); }, [manualOpen]);

  useEffect(() => {
    const node = listRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (following.current && !pauseScroll) node.scrollTo({ top: node.scrollHeight, behavior: "auto" });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [pauseScroll]);

  function jumpToLatest() {
    following.current = true;
    setPauseScroll(false);
    setNewTranscriptWaiting(false);
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "auto" });
  }

  async function submitManualTranscript() {
    if (adding || disabled || !manualText.trim()) return;
    setAdding(true);
    setManualError("");
    try {
      if (await addTranscript()) { setManualOpen(false); jumpToLatest(); }
      else setManualError("Transcript was not added. Your draft has been kept; try again.");
    } catch { setManualError("Transcript was not added. Your draft has been kept; try again."); }
    finally { setAdding(false); }
  }

  return (
    <section className="meeting-panel transcript-panel">
      <div className="panel-header">
        <h2>Transcript</h2>
        <span className="muted transcript-count">{recentTranscript.length ? `${recentTranscript.length} segments` : ""}</span>
      </div>
      <div className="transcript-floating-controls">
        <label className="checkbox-label small" title="Show Chinese translations"><input type="checkbox" checked={showTranslations} onChange={(event) => setShowTranslations(event.target.checked)} /> Translations</label>
        <label className="checkbox-label small" title="Pause automatic scrolling"><input type="checkbox" checked={pauseScroll} onChange={(event) => { setPauseScroll(event.target.checked); if (!event.target.checked) jumpToLatest(); }} /> Pause scroll</label>
        {!manualOpen ? <button className="manual-toggle secondary-button" onClick={() => setManualOpen(true)} disabled={disabled}><Plus size={13} /> Add manual transcript</button> : null}
      </div>
      <div className="transcript-list" ref={listRef} tabIndex={0} aria-label="Meeting transcript" onWheel={() => { userScrollUntil.current = Date.now() + 1000; }} onPointerDown={() => { userScrollUntil.current = Date.now() + 5000; }} onKeyDown={() => { userScrollUntil.current = Date.now() + 1000; }} onScroll={() => {
        const node = listRef.current;
        if (!node) return;
        const nearBottom = isNearScrollBottom(node.scrollHeight, node.scrollTop, node.clientHeight);
        if (nearBottom || Date.now() < userScrollUntil.current) following.current = nearBottom;
        if (following.current && !pauseScroll) setNewTranscriptWaiting(false);
      }}>
        {recentTranscript.length === 0 ? <div className="panel-empty"><Languages size={24} /><p>No transcript yet.</p><span>Start capture or add what was said.</span></div> : recentTranscript.map((seg) => (
          <div className={`segment ${speakerClass(seg.speaker)} ${seg.id === newestId ? "newest" : ""} ${expandedIds.has(seg.id) ? "expanded" : ""}`} key={seg.id}>
            <div className="segment-meta">
              <b>{speakerLabel(seg.speaker)}</b>
              <div className="segment-meta-right">
                {segmentBadges(seg).map((badge) => <em key={badge}>{badge}</em>)}
                <small>{formatSegmentTime(seg)}</small>
              </div>
            </div>
            {showTranslations ? <SegmentTranslation segment={seg} failed={translationFailedIds.has(seg.id)} retryTranslation={retryTranslation} /> : null}
            <span className={needsChineseTranslation(seg) ? "segment-original" : "segment-translation"}>{seg.text}</span>
            {seg.text.length > 320 || (seg.zhTranslation?.length ?? 0) > 180 ? <button className="segment-expand" aria-expanded={expandedIds.has(seg.id)} onClick={() => setExpandedIds(previous => {
              const next = new Set(previous); if (next.has(seg.id)) next.delete(seg.id); else next.add(seg.id); return next;
            })}>{expandedIds.has(seg.id) ? "Less" : "Show full text"}</button> : null}
          </div>
        ))}
      </div>
      {newTranscriptWaiting || pauseScroll ? <button className="jump-latest secondary-button" onClick={jumpToLatest}><ArrowDown size={13} /> {newTranscriptWaiting ? "New transcript" : "Latest"}</button> : null}
      <div className="meeting-guidance">
        <label htmlFor="meeting-guidance-input">会议补充</label>
        <textarea id="meeting-guidance-input" aria-label="输入转写更正或 AI 指令" placeholder="输入更正内容或对 AI 的要求…" value={guidance} onChange={event => setGuidance(event.target.value)} maxLength={1000} rows={2} disabled={disabled || guidanceBusy} />
        <div className="meeting-guidance-actions">
          <button type="button" className="secondary-button" title="将更正作为补充记录，保留原始转写" disabled={disabled || guidanceBusy || !guidance.trim()} onClick={() => void submitGuidance("correction")}>记录更正</button>
          <button type="button" disabled={disabled || guidanceBusy || !guidance.trim()} onClick={() => void submitGuidance("steer")}>引导 AI</button>
        </div>
        {guidanceMessage ? <small role="status">{guidanceMessage}</small> : null}
      </div>
      {manualOpen ? (
        <form className="manual-input compact-manual" onSubmit={event => { event.preventDefault(); void submitManualTranscript(); }}>
          <select aria-label="Manual transcript speaker" value={speaker} disabled={adding} onChange={(event) => setSpeaker(event.target.value as Speaker)}>
            <option value="remote">对方</option>
            <option value="user">我方</option>
            <option value="unknown">未知</option>
          </select>
          <textarea ref={inputRef} aria-label="Manual transcript text" placeholder="Type or paste what was said..." value={manualText} disabled={adding} onChange={(event) => { setManualText(event.target.value); setManualError(""); }} rows={3} />
          {manualError ? <p className="warning-text" role="alert">{manualError}</p> : null}
          <div className="manual-actions">
            <button type="submit" disabled={adding || disabled || !manualText.trim()}>{adding ? "Adding..." : "Add"}</button>
            <button type="button" className="secondary-button" disabled={adding} onClick={() => { setManualOpen(false); setManualError(""); }}>Cancel</button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function SegmentTranslation({ segment, failed, retryTranslation }: { segment: TranscriptSegment; failed: boolean; retryTranslation: (segmentId: string) => Promise<void> }) {
  if (!needsChineseTranslation(segment)) return null;
  const translated = stripTranslationSpeakerPrefix(segment.zhTranslation ?? "");
  if (translated) {
    return (
      <div className="segment-translation">
        <b>中文：</b>
        <span>{translated}</span>
      </div>
    );
  }
  return (
    <div className={`segment-translation ${failed ? "translation-failed" : "translation-pending"}`}>
      <b>{failed ? "Translation failed" : "Translating..."}</b>
      {failed ? <button className="inline-retry-button" onClick={() => void retryTranslation(segment.id)}>Retry</button> : null}
    </div>
  );
}

function SummaryPanel({ summaryHistory, output, selectedProvider, runTask, busy, hasTranscript }: { summaryHistory: SummaryHistoryItem[]; output: ModelTaskResponse; selectedProvider: LLMProviderId; runTask: (task: TaskType, userInstruction?: string) => Promise<void>; busy: boolean; hasTranscript: boolean }) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [autoFollow, setAutoFollow] = useState(true);
  const [newSummaryWaiting, setNewSummaryWaiting] = useState(false);
  const explicitPause = useRef(false);
  const following = useRef(true);
  const userScrollUntil = useRef(0);
  const newestId = summaryHistory.at(-1)?.id;
  const latest = summaryHistory.at(-1);

  function isNearBottom(): boolean {
    const node = listRef.current;
    if (!node) return true;
    return isNearScrollBottom(node.scrollHeight, node.scrollTop, node.clientHeight);
  }

  function scrollToLatest() {
    const node = listRef.current;
    if (!node) return;
    explicitPause.current = false;
    following.current = true;
    node.scrollTo({ top: node.scrollHeight, behavior: "auto" });
    setAutoFollow(true);
    setNewSummaryWaiting(false);
  }

  useEffect(() => {
    if (!summaryHistory.length) return;
    if (following.current && !explicitPause.current) {
      const frame = requestAnimationFrame(scrollToLatest);
      return () => cancelAnimationFrame(frame);
    } else {
      setNewSummaryWaiting(true);
    }
  }, [summaryHistory.length, newestId]);

  function handleScroll() {
    const atBottom = isNearBottom();
    if (atBottom || Date.now() < userScrollUntil.current) following.current = atBottom;
    setAutoFollow(following.current && !explicitPause.current);
    if (atBottom && !explicitPause.current) setNewSummaryWaiting(false);
  }

  useEffect(() => {
    const node = listRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => { if (following.current && !explicitPause.current) node.scrollTo({ top: node.scrollHeight, behavior: "auto" }); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <section className="meeting-panel summary-meeting-panel">
      <div className="panel-header">
        <div>
          <h2>Current Meaning</h2>
          <p className="panel-subtitle subtle">Rolling summary history, not word-by-word translation.</p>
        </div>
        <div className="summary-history-controls">
          <label className="checkbox-label small"><input type="checkbox" checked={autoFollow} onChange={(event) => { explicitPause.current = !event.target.checked; setAutoFollow(event.target.checked); if (event.target.checked) scrollToLatest(); }} /> Auto-follow</label>
          {newSummaryWaiting ? <button className="secondary-button latest-button" onClick={scrollToLatest}>New summary ↓</button> : <button className="secondary-button latest-button" onClick={scrollToLatest} disabled={!summaryHistory.length}>Latest ↓</button>}
          <span className={`source-pill source-${latest?.resultSource ?? output.resultSource ?? "idle"}`}>{latest ? formatHistorySource(latest) : formatSource(output, selectedProvider)}</span>
        </div>
      </div>
      {output.providerError ? <p className="warning-text">{friendlyLiveError(output.providerError)}</p> : null}
      <div className="summary-history-list" ref={listRef} tabIndex={0} aria-label="Live summary history" onWheel={() => { userScrollUntil.current = Date.now() + 1000; }} onPointerDown={() => { userScrollUntil.current = Date.now() + 5000; }} onKeyDown={() => { userScrollUntil.current = Date.now() + 1000; }} onScroll={handleScroll}>
        {summaryHistory.length ? summaryHistory.map((item) => <SummaryHistoryCard item={item} key={item.id} newest={item.id === newestId} />) : (
          <div className="summary-history-empty">
            <p>Start capture or add transcript. Live summaries will appear here.</p>
          </div>
        )}
      </div>
      <div className="button-row compact-actions">
        <button onClick={() => void runTask("realtime_summary")} disabled={busy || !hasTranscript}>{busy ? "Updating..." : "Refresh"}</button>
        <button className="secondary-button" onClick={() => void runTask("meeting_summary")} disabled={busy || !hasTranscript}>Meeting summary</button>
      </div>
    </section>
  );
}

function SummaryHistoryCard({ item, newest }: { item: SummaryHistoryItem; newest: boolean }) {
  const summaryLines = item.summary_zh.split(/\n+/).map((line) => line.replace(/^[-*]\s*/, "").trim()).filter(Boolean);
  return (
    <article className={`summary-history-card ${newest ? "newest" : ""}`}>
      <div className="summary-history-meta">
        <span>{formatClock(item.createdAt)}</span>
        <div>
          <em>{shortProviderLabel(item.providerId as LLMProviderId)}</em>
          {item.resultSource === "provider_partial" ? <em>Partial update</em> : null}
          {item.risk_level ? <b className={`risk risk-${item.risk_level}`}>{item.risk_level}</b> : null}
        </div>
      </div>
      <div className="summary-history-text">
        {summaryLines.length > 1 ? <ul>{summaryLines.slice(0, 4).map((line, idx) => <li key={`${item.id}-line-${idx}`}>{line}</li>)}</ul> : <p>{item.summary_zh}</p>}
      </div>
      {item.key_points_zh?.length ? (
        <ul className="summary-history-points">
          {item.key_points_zh.slice(0, 3).map((point, idx) => <li key={`${item.id}-point-${idx}`}>{point}</li>)}
        </ul>
      ) : null}
      {item.sourceTranscriptPreview ? <p className="summary-history-preview">{shortenText(item.sourceTranscriptPreview, 140)}</p> : null}
    </article>
  );
}

function RiskPanel({ output, runTask, busy, hasTranscript }: { output: ModelTaskResponse; runTask: (task: TaskType, userInstruction?: string) => Promise<void>; busy: boolean; hasTranscript: boolean }) {
  const [activeTerm, setActiveTerm] = useState<string>("");
  const whyItMatters = output.risk_notes_zh?.trim() || "No current risk note.";
  const assessed = Boolean(output.summary_zh.trim() || output.key_terms.length || output.reply_options.length);
  const safeMove = output.reply_options.find(reply => reply.tone === "conservative")?.english || output.reply_options[0]?.english || "Confirm the important point before agreeing.";
  const visibleTerms = output.key_terms.slice(0, 5);
  return (
    <section className="meeting-panel risk-panel">
      <div className={`risk-card ${assessed ? `risk-card-${output.risk_level}` : "risk-unassessed"}`}>
        <div className="risk-section">
          <span>Risk level</span>
          <div className={`risk ${assessed ? `risk-${output.risk_level}` : "risk-unassessed"}`}>{assessed ? output.risk_level : "Not assessed"}</div>
        </div>
        <div className="risk-section">
          <span>Why it matters</span>
          <p>{assessed ? whyItMatters : "Risk context will appear after the first AI update."}</p>
        </div>
        <div className="risk-section">
          <span>Safe move</span>
          <p>{assessed ? safeMove : "Use a safe shortcut below if you need time to understand."}</p>
        </div>
      </div>
      <div className="terms-card">
        <div className="panel-header">
          <h2>Key Terms</h2>
          <div className="button-row">
            <button className="secondary-button" disabled={busy || !hasTranscript} onClick={() => void runTask("background_explanation")}>{visibleTerms.length ? "Explain more" : "Refresh terms"}</button>
          </div>
        </div>
        {visibleTerms.length ? (
          <div className="term-compact-list">
            {visibleTerms.map((term) => (
              <button className={term.term === activeTerm ? "active" : ""} aria-expanded={term.term === activeTerm} title={term.explanation_zh} key={term.term} onClick={() => setActiveTerm(term.term === activeTerm ? "" : term.term)}>
                <span><b>{term.term}</b>{term.category ? <small>{term.category}</small> : null}</span>
                <em>{term.term === activeTerm ? term.explanation_zh || "待解释" : shortenText(term.explanation_zh || "待解释", 74)}</em>
                {term.term === activeTerm && term.suggested_question_en ? <strong>{term.suggested_question_en}</strong> : null}
              </button>
            ))}
          </div>
        ) : <p className="muted">Key terms will appear automatically after analysis.</p>}
      </div>
    </section>
  );
}

function ReplyDock({ output, largeTextMode, copyAllReplies, copyReply, setLargeTextMode, runTask, regenerateReplies, replyStatus, busy, hasTranscript, message }: {
  output: ModelTaskResponse;
  largeTextMode: boolean;
  copyAllReplies: () => void;
  copyReply: (text: string) => void;
  setLargeTextMode: (updater: (value: boolean) => boolean) => void;
  runTask: (task: TaskType, userInstruction?: string) => Promise<void>;
  regenerateReplies: () => Promise<void>;
  replyStatus: ReplyStatus;
  busy: boolean;
  hasTranscript: boolean;
  message: string;
}) {
  const aiReplies = output.reply_options.slice(0, 6);
  return (
    <section className={`reply-dock ${largeTextMode ? "large-replies" : ""} ${aiReplies.length ? "" : "empty-replies"}`}>
      <div className="dock-header">
        <div>
          <h2>AI Suggested Replies</h2>
          <p role="status">{replyStatus === "replies.regenerating" ? "Regenerating alternatives..." : replyStatus === "replies.generating" ? "Generating replies..." : replyStatus === "replies.failed" ? message : ""}</p>
        </div>
        <div className="button-row">
          <button onClick={() => void runTask("reply_options")} disabled={busy || !hasTranscript}>Generate AI replies</button>
          <button className="secondary-button" onClick={() => void regenerateReplies()} disabled={busy || !aiReplies.length || !hasTranscript}>Regenerate replies</button>
          <button className="secondary-button" onClick={copyAllReplies} disabled={!aiReplies.length}>Copy all</button>
          <button className="secondary-button" aria-pressed={largeTextMode} onClick={() => setLargeTextMode((value) => !value)}>{largeTextMode ? "Normal text" : "Large text"}</button>
        </div>
      </div>
      <ReplyRow replies={aiReplies} emptyText="AI replies will appear here." />
      <SafeShortcutRow copyReply={copyReply} />
    </section>
  );
}

function ReplyRow({ replies, emptyText }: { replies: ReplyOption[]; emptyText?: string }) {
  return (
    <div className={`reply-row-block ai-replies-block ${replies.length ? "" : "empty"}`}>
      <div className={`reply-options ai ${replies.length ? "" : "empty"}`}>
        {replies.length ? replies.map((option, idx) => (
          <article className="reply-card" key={`ai-${option.english}-${idx}`}>
            <div className="reply-card-header">
              <span>{option.label_zh}</span>
              <div className="reply-tags">
                <b>Alt+{idx + 1}</b>
                {idx === 0 ? <b>Recommended</b> : null}
              </div>
            </div>
            <strong title={option.english}>{option.english}</strong>
          </article>
        )) : <p className="muted">{emptyText}</p>}
      </div>
    </div>
  );
}

function SafeShortcutRow({ copyReply }: { copyReply: (text: string) => void }) {
  const shortcuts = [
    { label: "Repeat", shortcut: "Alt+R", option: PERMANENT_SAFE_REPLIES[0] },
    { label: "Simpler", shortcut: "Alt+S", option: PERMANENT_SAFE_REPLIES[1] },
    { label: "Written", shortcut: "Alt+W", option: PERMANENT_SAFE_REPLIES[2] },
    { label: "Review first", shortcut: "Alt+N", option: PERMANENT_SAFE_REPLIES[3] },
  ].filter((item): item is { label: string; shortcut: string; option: ReplyOption } => Boolean(item.option));

  return (
    <div className="safe-shortcut-row" aria-label="Permanent safe replies">
      <span>Safe shortcuts</span>
      <div className="safe-shortcuts">
        {shortcuts.map((item) => (
          <button
            key={item.shortcut}
            className="safe-shortcut"
            title={`${item.option.english} (${item.shortcut})`}
            onClick={() => copyReply(item.option.english)}
          >
            <b>{item.label}</b>
            <small>{item.shortcut}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function SummaryView({ session, savedSessions, openSession, sessionBusy, exportBusy, summaryError, sessionSummary, summaryHistory, recentTranscript, endSessionStatus, exportMessage, generateSummary, exportSummary, exportTimelineCsv, emergencyExportCurrentSession, exportAllSessions, openExportFolder }: {
  session: SessionRecord | null;
  savedSessions: SessionRecord[];
  openSession: (id: string) => Promise<void>;
  sessionBusy: boolean;
  exportBusy: boolean;
  summaryError: string;
  sessionSummary: SessionSummaryRecord | null;
  summaryHistory: SummaryHistoryItem[];
  recentTranscript: TranscriptSegment[];
  endSessionStatus: string;
  exportMessage: string;
  generateSummary: () => Promise<void>;
  exportSummary: (format: "markdown" | "txt" | "html", language: SummaryLanguage) => Promise<void>;
  exportTimelineCsv: () => Promise<void>;
  emergencyExportCurrentSession: (language: SummaryLanguage) => Promise<void>;
  exportAllSessions: (format: "markdown" | "txt" | "html", language: SummaryLanguage) => Promise<void>;
  openExportFolder: () => Promise<void>;
}) {
  const [summaryLanguage, setSummaryLanguage] = useState<SummaryLanguage>(() => {
    try { return localStorage.getItem("escopilot.summary-language") === "en" ? "en" : "zh"; } catch { return "zh"; }
  });
  const [copyMessage, setCopyMessage] = useState("");
  const [showTimelineDetails, setShowTimelineDetails] = useState(false);
  const hasSummary = sessionSummaryHasContent(sessionSummary);
  const summaryFailed = endSessionStatus === "failed";
  const endedEmpty = session?.status === "ended" && !recentTranscript.length && !hasSummary;
  const summaryText = selectSummaryText(sessionSummary, summaryLanguage);
  const decisions = summaryDisplayItems(sessionSummary?.decisions, sessionSummary?.decisionsMade);
  const tasks = summaryTaskItems(sessionSummary?.tasks, sessionSummary?.actionItems);
  const risks = summaryDisplayItems(sessionSummary?.riskItems, sessionSummary?.risks);
  const unresolved = summaryDisplayItems(sessionSummary?.unresolvedQuestionItems, sessionSummary?.unresolvedQuestions);
  const hasTimeline = summaryHistory.length > 0;
  const hasAnyExportContent = hasSummary || hasTimeline || recentTranscript.length > 0;
  function changeLanguage(language: SummaryLanguage) {
    setSummaryLanguage(language);
    try { localStorage.setItem("escopilot.summary-language", language); } catch { /* The view remains usable without persistence. */ }
  }

  async function copyTimeline() {
    const text = hasTimeline
      ? summaryHistory.map((item) => {
        const selected = selectLiveSummaryText(item, summaryLanguage);
        const points = selectLiveKeyPoints(item, summaryLanguage).slice(0, 3);
        const terms = item.key_terms?.map((term) => term.term).filter(Boolean).join(", ") || "None";
        return [`[${formatTimelineRange(item)}]`, selected.text, points.length ? points.map((point) => `- ${point}`).join("\n") : "", `Risk: ${item.risk_level ?? "none"}`, `Terms: ${terms}`].filter(Boolean).join("\n");
      }).join("\n\n")
      : (summaryLanguage === "zh" ? "暂无实时大意记录。" : "No live summary timeline yet.");
    try { await navigator.clipboard.writeText(text); setCopyMessage("Timeline copied."); }
    catch { setCopyMessage("Could not copy timeline. Try again."); }
  }

  return (
    <div className="page-scroll summary-view">
      <div className="page-header">
        <div>
          <h1>Review & Summary</h1>
          <p title={session?.title}>{session?.title ?? "No session selected"}</p>
        </div>
        <div className="button-row">
          <button onClick={() => void generateSummary()} disabled={sessionBusy || !recentTranscript.length}>{sessionBusy ? "Generating..." : hasSummary ? "Regenerate Summary" : "Generate Summary"}</button>
          <button className="secondary-button" onClick={() => void exportSummary("markdown", summaryLanguage)} disabled={exportBusy || !hasAnyExportContent}>{exportBusy ? "Exporting..." : "Export Markdown"}</button>
          <details className="export-menu">
            <summary>More exports</summary>
            <div className="export-menu-actions">
              <button className="secondary-button" onClick={() => void exportSummary("txt", summaryLanguage)} disabled={exportBusy || !hasAnyExportContent}>Export TXT</button>
              <button className="secondary-button" onClick={() => void exportSummary("html", summaryLanguage)} disabled={exportBusy || !hasAnyExportContent}>Export HTML</button>
              <button className="secondary-button" onClick={() => void emergencyExportCurrentSession(summaryLanguage)} disabled={exportBusy || !hasAnyExportContent}>Emergency Export Current Session</button>
              <button className="secondary-button" onClick={() => void exportAllSessions("markdown", summaryLanguage)} disabled={exportBusy || !savedSessions.length}>Export All Sessions</button>
            </div>
          </details>
          <button className="secondary-button" onClick={() => void openExportFolder()}>Open export folder</button>
          <div className="language-toggle" role="group" aria-label="Summary language">
            <button className={summaryLanguage === "zh" ? "active" : ""} aria-pressed={summaryLanguage === "zh"} onClick={() => changeLanguage("zh")}>中文</button>
            <button className={summaryLanguage === "en" ? "active" : ""} aria-pressed={summaryLanguage === "en"} onClick={() => changeLanguage("en")}>English</button>
          </div>
        </div>
      </div>
      <div className="summary-session-row">
        <label>Session<select value={session?.id ?? ""} disabled={sessionBusy} onChange={event => void openSession(event.target.value)}>
          {!session ? <option value="">Select a session</option> : null}
          {session && !savedSessions.some(item => item.id === session.id) ? <option value={session.id}>{session.title}</option> : null}
          {savedSessions.map(item => <option key={item.id} value={item.id}>{item.title} · {new Date(item.createdAt).toLocaleDateString()}</option>)}
        </select></label>
        <span className="source-pill">{sessionBusy ? "Generating summary" : sessionStatusLabel(session?.status)}</span>
        <span className="muted">{recentTranscript.length} transcript segments · {summaryHistory.length} live summaries</span>
      </div>
      {summaryError && !summaryFailed ? <p className="warning-card" role="alert">{summaryError}</p> : null}
      {exportMessage ? <div className="export-feedback" role="status"><span>{exportMessage}</span><button className="secondary-button" onClick={() => void openExportFolder()}>Open export folder</button></div> : null}
      {summaryFailed ? (
        <section className="warning-card summary-failure" role="alert">
          <strong>Summary generation needs attention.</strong>
          <span>{summaryError || "Regenerate the summary when the transcript is ready."}</span>
          <button disabled={sessionBusy || !recentTranscript.length} onClick={() => void generateSummary()}>Retry summary</button>
        </section>
      ) : null}
      {!hasSummary ? (
        <section className="panel empty-summary-guide">
          <h2>{endedEmpty ? "Session ended without a transcript" : "No session summary yet"}</h2>
          {endedEmpty ? <p>No summary was generated. Return to Live to start a new session.</p> : <ol>
            <li>Add transcript manually or run live capture.</li>
            <li>Click Generate Summary.</li>
            <li>Review decisions, tasks, risks, and open questions before exporting.</li>
          </ol>}
        </section>
      ) : null}
      <section className="summary-grid">
        <div className="panel summary-main">
          <div className="panel-header">
            <h2>{summaryLanguage === "zh" ? "会议总结" : "Session summary"}</h2>
            <div className="button-row">
              {summaryText.fallback ? <span className="fallback-badge">{summaryLanguage === "zh" ? "中文版本暂不可用" : "English version unavailable"}</span> : null}
              <span className="source-pill">{sessionBusy ? "Generating" : hasSummary ? "Saved" : "Not generated"}</span>
            </div>
          </div>
          {hasSummary ? <p className="summary-text">{summaryText.text}</p> : <p className="muted">Summary will appear here after generation.</p>}
        </div>
        <div className="panel">
          <h2>{summaryLanguage === "zh" ? "明确决议" : "Decisions"}</h2>
          {decisions.length ? (
            <ul className="summary-module-list">
              {decisions.map((item, idx) => {
                const selected = selectBilingualText(item, summaryLanguage);
                return <li key={`${selected.text}-${idx}`}>{selected.text}{selected.fallback ? <em>{summaryLanguage === "zh" ? "中文版本暂不可用" : "English version unavailable"}</em> : null}</li>;
              })}
            </ul>
          ) : <p className="muted">{summaryLanguage === "zh" ? "未记录明确决议。" : "No decisions recorded."}</p>}
        </div>
        <div className="panel">
          <h2>{summaryLanguage === "zh" ? "待办任务" : "Tasks / To-dos"}</h2>
          {tasks.length ? (
            <div className="task-list">
              {tasks.map((item, idx) => {
                const selected = selectTaskText(item, summaryLanguage);
                return (
                  <div className="task-item" key={`${selected.text}-${idx}`}>
                    <strong>{selected.text}</strong>
                    <span>{[item.owner ? `Owner: ${item.owner}` : "", item.due_date ? `Due: ${item.due_date}` : "", item.status ? `Status: ${item.status}` : ""].filter(Boolean).join(" · ") || "Open"}</span>
                    {selected.fallback ? <em>{summaryLanguage === "zh" ? "中文版本暂不可用" : "English version unavailable"}</em> : null}
                  </div>
                );
              })}
            </div>
          ) : <p className="muted">{summaryLanguage === "zh" ? "未记录待办任务。" : "No tasks recorded."}</p>}
        </div>
        <div className="panel">
          <h2>{summaryLanguage === "zh" ? "风险 / 未决问题" : "Risks / Open Questions"}</h2>
          {risks.length || unresolved.length ? (
            <div className="summary-two-column">
              <div>
                <h3>{summaryLanguage === "zh" ? "风险" : "Risks"}</h3>
                {risks.length ? <ul className="summary-module-list">{risks.map((item, idx) => <li key={`risk-${idx}`}>{selectBilingualText(item, summaryLanguage).text}</li>)}</ul> : <p className="muted">{summaryLanguage === "zh" ? "未记录风险。" : "No risks recorded."}</p>}
              </div>
              <div>
                <h3>{summaryLanguage === "zh" ? "未决问题" : "Open questions"}</h3>
                {unresolved.length ? <ul className="summary-module-list">{unresolved.map((item, idx) => <li key={`question-${idx}`}>{selectBilingualText(item, summaryLanguage).text}</li>)}</ul> : <p className="muted">{summaryLanguage === "zh" ? "未记录未决问题。" : "No open questions recorded."}</p>}
              </div>
            </div>
          ) : <p className="muted">{summaryLanguage === "zh" ? "未记录风险或未决问题。" : "No risks or open questions recorded."}</p>}
        </div>
        <div className="panel live-summary-timeline-panel">
          <div className="panel-header">
            <div>
              <h2>{summaryLanguage === "zh" ? "实时大意时间线" : "Live Summary Timeline"}</h2>
              <p className="panel-subtitle subtle">{summaryLanguage === "zh" ? "会议中的滚动大意记录，可用于复盘上下文变化。" : "Chronological rolling summaries captured during the meeting."}</p>
            </div>
            <div className="button-row">
              <button className="secondary-button" onClick={() => void copyTimeline()} disabled={!hasTimeline}>Copy timeline</button>
              <button className="secondary-button" onClick={() => void exportTimelineCsv()} disabled={exportBusy || !hasTimeline}>Export CSV</button>
              <label className="checkbox-label small"><input type="checkbox" checked={showTimelineDetails} onChange={(event) => setShowTimelineDetails(event.target.checked)} /> Show details</label>
            </div>
          </div>
          {copyMessage ? <p className="muted" role="status">{copyMessage}</p> : null}
          <LiveSummaryTimelineTable items={summaryHistory} language={summaryLanguage} showDetails={showTimelineDetails} />
        </div>
      </section>
      <section className="panel transcript-review">
        <h2>{summaryLanguage === "zh" ? "完整记录" : "Full transcript"}</h2>
        <div className="review-transcript-list">
          {recentTranscript.length ? recentTranscript.map((seg) => {
            const zh = stripTranslationSpeakerPrefix(seg.zhTranslation ?? "");
            const primary = summaryLanguage === "zh" && zh ? zh : seg.text;
            const secondary = summaryLanguage === "zh" && zh ? seg.text : zh;
            return (
              <div className="review-segment" key={seg.id}>
                <b>{speakerLabel(seg.speaker)}</b>
                <span><small>{formatSegmentTime(seg)}</small>{primary}</span>
                {secondary ? <small>{summaryLanguage === "zh" ? "Original: " : "中文："}{secondary}</small> : null}
              </div>
            );
          }) : <p className="muted">No transcript yet.</p>}
        </div>
      </section>
    </div>
  );
}

function LiveSummaryTimelineTable({ items, language, showDetails }: { items: SummaryHistoryItem[]; language: SummaryLanguage; showDetails: boolean }) {
  if (!items.length) {
    return <p className="muted timeline-empty">{language === "zh" ? "暂无实时大意记录。" : "No live summary timeline yet."}</p>;
  }
  return (
    <div className="live-summary-table-wrap">
      <table className="live-summary-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Summary</th>
            <th>Key Points</th>
            <th>Risk</th>
            <th>Key Terms</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const summary = selectLiveSummaryText(item, language);
            const points = selectLiveKeyPoints(item, language);
            const riskNotes = selectLiveRiskNotes(item, language);
            return (
              <tr key={item.id}>
                <td className="timeline-time">{formatTimelineRange(item)}</td>
                <td>
                  <p className="timeline-summary-text">{summary.text}</p>
                  {summary.fallback ? <em className="fallback-badge">{language === "zh" ? "中文版本暂不可用" : "English version unavailable"}</em> : null}
                  {showDetails && item.sourceTranscriptPreview ? <small>{item.sourceTranscriptPreview}</small> : null}
                </td>
                <td>
                  {points.length ? (
                    <ul className="timeline-points">
                      {points.slice(0, showDetails ? 8 : 3).map((point, idx) => <li key={`${item.id}-point-${idx}`}>{point}</li>)}
                      {!showDetails && points.length > 3 ? <li className="muted">+{points.length - 3} more</li> : null}
                    </ul>
                  ) : <span className="muted">-</span>}
                </td>
                <td>
                  <span className={`risk risk-${item.risk_level ?? "none"}`}>{item.risk_level ?? "none"}</span>
                  {showDetails && riskNotes ? <small>{riskNotes}</small> : null}
                </td>
                <td>
                  {item.key_terms?.length ? (
                    <div className="timeline-term-chips">
                      {item.key_terms.slice(0, showDetails ? 8 : 5).map((term) => (
                        <span key={`${item.id}-${term.term}`} title={language === "en" ? term.explanation_en ?? term.explanation_zh : term.explanation_zh ?? term.explanation_en}>
                          {term.term}
                        </span>
                      ))}
                    </div>
                  ) : <span className="muted">-</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SettingsView(props: {
  copilotSnapshot?: CopilotSnapshot;
  mode: ESCopilotMode;
  policy: { sensitivity: string; asr: ASRProviderId; llm: LLMProviderId; cloud: boolean };
  selectedProvider: LLMProviderId;
  setSelectedProvider: (provider: LLMProviderId) => void;
  providerOptions: ProviderOption[];
  mockEnabled: boolean;
  localAsrEnabled: boolean;
  providerHealth: ProviderHealthResponse | null;
  checkProviders: () => Promise<void>;
  testHomeChat: () => Promise<void>;
  selectedAudioFile: AudioFileSelection | null;
  chooseAudioFile: () => Promise<void>;
  asrProvider: ASRProviderId;
  setAsrProvider: (provider: ASRProviderId) => void;
  asrLanguage: ASRLanguage;
  setAsrLanguage: (language: ASRLanguage) => void;
  asrSpeaker: Speaker;
  setAsrSpeaker: (speaker: Speaker) => void;
  autoAnalyzeAfterAsr: boolean;
  setAutoAnalyzeAfterAsr: (value: boolean) => void;
  transcribeAudioFile: () => Promise<void>;
  asrError: string;
  listAudioDevices: () => Promise<void>;
  audioDevices: AudioDeviceInfo[];
  liveAudioStatus: LiveAudioStatus;
  liveCapturing: boolean;
  liveQueueLength: number;
  liveMaxQueue: number;
  liveAnalysisStatus: string;
  lastChunkText: string;
  lastAsrStatus: string;
  lastLiveAsrResult: string;
  lastAsrProviderModel: string;
  lastAsrAt: string;
  lastAsrError: string;
  lastAnalysisAt: string;
  lastAnalysisError: string;
  lastTranscriptSource: string;
  lastResultSource: string;
  liveError: string;
  livePipelineEvents: LivePipelineEvent[];
  settingsSnapshot: SettingsSnapshot | null;
  settingsDraft: SettingsDraft | null;
  setSettingsDraft: (draft: SettingsDraft) => void;
  saveSettings: () => Promise<void>;
  settingsMessage: string;
  settingsSaving: boolean;
  settingsHaveChanges: boolean;
  diagnosticBusy: string;
  reloadSettings: () => Promise<unknown>;
  openDataFolder: () => Promise<unknown>;
  openLogsFolder: () => Promise<unknown>;
  openExportFolder: () => Promise<unknown>;
  sessionManagement: SessionManagementSnapshot | null;
  selectedManagedSessionId: string;
  setSelectedManagedSessionId: (id: string) => void;
  reloadSessionManagement: () => Promise<void>;
  openManagedSession: (id: string) => Promise<void>;
  deleteManagedSession: (id: string) => Promise<void>;
  deleteAllSessions: () => Promise<void>;
  exportManagedSession: (id: string) => Promise<void>;
  copyDiagnosticSummary: () => Promise<void>;
  runReadinessCheck: () => Promise<void>;
  readinessResult: ReadinessResult | null;
  diagnosticSummary: string;
  resetLiveLayoutSettings: () => void;
}) {
  const draft = props.settingsDraft;
  const [settingsTab, setSettingsTab] = useState<"providers" | "audio" | "advanced">("providers");
  const [groqChecking, setGroqChecking] = useState(false);
  const [groqConnectionMessage, setGroqConnectionMessage] = useState("");
  useEffect(() => { setGroqConnectionMessage(""); }, [props.settingsSnapshot]);
  const testGroq = async () => {
    setGroqChecking(true);
    try {
      const result = await window.escopilot.testGroqConnection();
      setGroqConnectionMessage(`${result.message}${result.configured ? ` (${result.latencyMs} ms)` : ""}`);
    } catch { setGroqConnectionMessage("Groq connection check failed. Retry from Settings."); }
    finally { setGroqChecking(false); }
  };
  const selectedManagedSession = props.sessionManagement?.sessions.find((item) => item.id === props.selectedManagedSessionId);
  const patchDraft = (patch: Partial<SettingsDraft>) => {
    if (draft) props.setSettingsDraft({ ...draft, ...patch });
  };

  return (
    <div className="page-scroll settings-view">
      <div className="page-header">
        <div>
          <h1>Settings & Diagnostics</h1>
          <p>Local configuration and meeting diagnostics</p>
        </div>
        <div className="button-row">
          <button disabled={Boolean(props.diagnosticBusy)} onClick={() => void props.checkProviders()}>Check Providers</button>
          <button className="secondary-button" disabled={Boolean(props.diagnosticBusy)} onClick={() => void props.testHomeChat()}>Test Home Qwen Chat</button>
        </div>
      </div>
      <div className="settings-tabs" role="tablist" aria-label="Settings sections">
        <button role="tab" aria-selected={settingsTab === "providers"} className={settingsTab === "providers" ? "active" : ""} onClick={() => setSettingsTab("providers")}>Provider Setup</button>
        <button role="tab" aria-selected={settingsTab === "audio"} className={settingsTab === "audio" ? "active" : ""} onClick={() => setSettingsTab("audio")}>Audio & Testing</button>
        <button role="tab" aria-selected={settingsTab === "advanced"} className={settingsTab === "advanced" ? "active" : ""} onClick={() => setSettingsTab("advanced")}>Advanced Diagnostics</button>
      </div>
      {props.settingsMessage || props.diagnosticBusy ? <div className="settings-feedback" role="status">{props.settingsMessage || `${props.diagnosticBusy}...`}</div> : null}
      <section className="settings-grid">
        {settingsTab === "providers" ? <section className="settings-section provider-settings-section">
          <label className="session-provider-select">Current session provider
            <select value={props.selectedProvider} onChange={event => props.setSelectedProvider(event.target.value as LLMProviderId)}>
              {props.providerOptions.map(provider => <option key={provider.id} value={provider.id}>{provider.label}</option>)}
            </select>
          </label>
          <ReasoningSettingsPanel snapshot={props.copilotSnapshot} />
          <div className="section-heading">
            <h2>Provider Settings</h2>
            <p>Defaults used by the live meeting workflow.</p>
          </div>
          <div className="panel">
            <div className="panel-header">
              <div>
                <h2>Config source</h2>
                <p className="panel-subtitle">{props.settingsSnapshot?.source.configSource ?? "loading"} · {props.settingsSnapshot?.source.packaged ? "packaged" : "dev"} mode</p>
              </div>
              <div className="button-row">
                {props.settingsHaveChanges ? <span className="unsaved-badge">Unsaved changes</span> : null}
                <button className="secondary-button" disabled={props.settingsSaving || Boolean(props.diagnosticBusy)} onClick={() => void props.reloadSettings()}>Reload</button>
                <button className="secondary-button" disabled={groqChecking || props.settingsSaving || props.settingsHaveChanges} title={props.settingsHaveChanges ? "Save Settings before testing" : "Verify the saved Groq key without uploading audio"} onClick={() => void testGroq()}>{groqChecking ? "Checking Groq..." : "Test Groq API"}</button>
                <button onClick={() => void props.saveSettings()} disabled={!draft || props.settingsSaving || !props.settingsHaveChanges}>{props.settingsSaving ? "Saving..." : "Save Settings"}</button>
              </div>
            </div>
            {groqConnectionMessage ? <p className="settings-message" role="status">{groqConnectionMessage}</p> : null}
            {props.settingsSnapshot?.source.configWarning ? <p className="warning-card">{props.settingsSnapshot.source.configWarning}</p> : null}
            <fieldset disabled={props.settingsSaving} className="settings-form-grid settings-config-grid">
              <label>Default meeting context
                <select value={draft?.defaultMode ?? "general"} onChange={(event) => patchDraft({ defaultMode: event.target.value as ESCopilotMode })}>
                  <option value="general">Auto · infer meeting topic</option>
                  <option value="lawyer">lawyer</option>
                  <option value="accountant">accountant</option>
                  <option value="doctor">doctor</option>
                  <option value="court-safe">court-safe</option>
                </select>
              </label>
              <label>Home Qwen base URL
                <input value={draft?.homeQwenBaseUrl ?? ""} onChange={(event) => patchDraft({ homeQwenBaseUrl: event.target.value })} />
              </label>
              <label>Home Qwen model
                <input value={draft?.homeQwenModel ?? ""} onChange={(event) => patchDraft({ homeQwenModel: event.target.value })} />
              </label>
              <label>Home Qwen timeout ms
                <input className="number-input" type="number" min={1000} value={draft?.homeQwenTimeoutMs ?? 20000} onChange={(event) => patchDraft({ homeQwenTimeoutMs: Number(event.target.value) })} />
              </label>
              <label>Home Qwen API key
                <input type="password" value={draft?.homeQwenApiKey ?? ""} placeholder={props.settingsSnapshot?.diagnostics.homeQwen.apiKeyMasked || "not set"} onChange={(event) => patchDraft({ homeQwenApiKey: event.target.value })} />
              </label>
              <div>OpenAI audio · USD 100/month
                <p>{props.settingsSnapshot?.diagnostics.openAiAudioConfigured ? "API key configured" : "Set OPENAI_API_KEY in the active .env and restart."}</p>
                <small>{typeof props.settingsSnapshot?.diagnostics.openAiReservedUsd === "number"
                  ? `Reserved this UTC month: USD ${props.settingsSnapshot.diagnostics.openAiReservedUsd.toFixed(3)} / 100`
                  : "Transcription only. A working local budget is required."}</small>
              </div>
              <label>Groq API key
                <input type="password" aria-label="Groq API key" aria-describedby="groq-key-status" value={draft?.groqApiKey ?? ""} placeholder={props.settingsSnapshot?.diagnostics.groqAsr.apiKeyMasked || "not set"} onChange={(event) => patchDraft({ groqApiKey: event.target.value })} />
                <small id="groq-key-status" data-testid="groq-key-status">{props.settingsSnapshot?.diagnostics.groqAsr.apiKeyExists ? "Configured · key saved" : "Not configured"}{draft?.groqApiKey.trim() ? " · unsaved change" : ""}</small>
              </label>
              <label>Groq default model
                <select value={draft?.groqAsrModel ?? "whisper-large-v3-turbo"} onChange={(event) => patchDraft({ groqAsrModel: event.target.value as SettingsDraft["groqAsrModel"] })}>
                  <option value="whisper-large-v3-turbo">whisper-large-v3-turbo</option>
                  <option value="whisper-large-v3">whisper-large-v3</option>
                </select>
              </label>
              <label>Groq timeout ms
                <input className="number-input" type="number" min={1000} value={draft?.groqAsrTimeoutMs ?? 30000} onChange={(event) => patchDraft({ groqAsrTimeoutMs: Number(event.target.value) })} />
              </label>
              <details className="settings-group"><summary>Local ASR</summary><div className="settings-form-grid">
              <label className="checkbox-label setting-checkbox"><input type="checkbox" checked={draft?.localAsrEnabled ?? false} onChange={(event) => patchDraft({ localAsrEnabled: event.target.checked })} /> Enable local ASR</label>
              <label>Local ASR base URL
                <input value={draft?.localAsrBaseUrl ?? ""} onChange={(event) => patchDraft({ localAsrBaseUrl: event.target.value })} />
              </label>
              <label>Local ASR model
                <input value={draft?.localAsrModel ?? ""} onChange={(event) => patchDraft({ localAsrModel: event.target.value })} />
              </label>
              <label>Local ASR timeout ms
                <input className="number-input" type="number" min={1000} value={draft?.localAsrTimeoutMs ?? 60000} onChange={(event) => patchDraft({ localAsrTimeoutMs: Number(event.target.value) })} />
              </label>
              <label>Local ASR API key
                <input type="password" value={draft?.localAsrApiKey ?? ""} placeholder={props.settingsSnapshot?.diagnostics.localAsr.apiKeyMasked || "optional"} onChange={(event) => patchDraft({ localAsrApiKey: event.target.value })} />
              </label>
              </div></details>
              <details className="settings-group"><summary>Audio timing & advanced options</summary><div className="settings-form-grid">
              <label>Chunk seconds
                <input className="number-input" type="number" min={3} value={draft?.audioChunkSeconds ?? 8} onChange={(event) => patchDraft({ audioChunkSeconds: Number(event.target.value) })} />
              </label>
              <label>Overlap ms
                <input className="number-input" type="number" min={0} value={draft?.audioOverlapMs ?? 500} onChange={(event) => patchDraft({ audioOverlapMs: Number(event.target.value) })} />
              </label>
              <label>VAD RMS threshold
                <input className="number-input" type="number" step="0.001" min={0} max={1} value={draft?.audioVadRmsThreshold ?? 0.008} onChange={(event) => patchDraft({ audioVadRmsThreshold: Number(event.target.value) })} />
              </label>
              <label className="checkbox-label setting-checkbox"><input type="checkbox" checked={draft?.audioVadEnabled ?? false} onChange={(event) => patchDraft({ audioVadEnabled: event.target.checked })} /> VAD enabled</label>
              <label className="checkbox-label setting-checkbox"><input type="checkbox" checked={draft?.audioForceChunk ?? true} onChange={(event) => patchDraft({ audioForceChunk: event.target.checked })} /> Force timed chunks</label>
              <label>Audio temp directory
                <input value={draft?.audioTempDir ?? ""} onChange={(event) => patchDraft({ audioTempDir: event.target.value })} />
              </label>
              <label>Max ASR queue
                <input className="number-input" type="number" min={1} value={draft?.liveAsrMaxQueue ?? 3} onChange={(event) => patchDraft({ liveAsrMaxQueue: Number(event.target.value) })} />
              </label>
              <label className="checkbox-label setting-checkbox"><input type="checkbox" checked={draft?.saveAudioDebug ?? false} onChange={(event) => patchDraft({ saveAudioDebug: event.target.checked })} /> Save audio debug</label>
              <label className="checkbox-label setting-checkbox"><input type="checkbox" checked={draft?.verboseLogs ?? false} onChange={(event) => patchDraft({ verboseLogs: event.target.checked })} /> Verbose logs</label>
              </div></details>
              <details className="settings-group"><summary>Storage & export folders</summary><div className="settings-form-grid">
              <label>Storage directory
                <input value={draft?.storageDir ?? ""} onChange={(event) => patchDraft({ storageDir: event.target.value })} />
              </label>
              <label>Export directory
                <input value={draft?.exportDir ?? ""} onChange={(event) => patchDraft({ exportDir: event.target.value })} />
              </label>
              </div></details>
            </fieldset>
            <div className="policy-card settings-policy">
              <span>Env: {props.settingsSnapshot?.source.envPath ?? "loading"}</span>
              <span>Settings: {props.settingsSnapshot?.source.settingsPath ?? "loading"}</span>
              <span>Cloud fallback sensitive modes: off</span>
              <span>Mock: {props.mockEnabled ? "enabled" : "disabled"}</span>
              <span>Court Safe: live capture locked off</span>
              <span>Secrets are stored locally and masked in UI.</span>
            </div>
            <div className="button-row">
              <button className="secondary-button" onClick={() => void props.openDataFolder()}>Open data folder</button>
              <button className="secondary-button" onClick={() => void props.openLogsFolder()}>Open logs folder</button>
              <button className="secondary-button" onClick={() => void props.openExportFolder()}>Open export folder</button>
            </div>
          </div>
        </section> : null}
        {settingsTab !== "providers" ? <section className="settings-section diagnostics-section">
          <div className="section-heading">
            <h2>{settingsTab === "audio" ? "Audio & Testing" : "Advanced Diagnostics"}</h2>
            <p>{settingsTab === "audio" ? "Readiness checks, file ASR, and device checks for meeting setup." : "Provider health, session data, pipeline events, and debug state."}</p>
          </div>
          <div className="diagnostics-grid">
            {settingsTab === "audio" ? <div className="panel">
              <h2>Meeting Readiness</h2>
              <p className="panel-subtitle">Checks Home Qwen, ASR, sidecar availability, storage, and sensitive-mode policy before a meeting.</p>
              <div className="button-row">
                <button disabled={Boolean(props.diagnosticBusy)} onClick={() => void props.runReadinessCheck()}>Run readiness check</button>
                <button className="secondary-button" disabled={Boolean(props.diagnosticBusy)} onClick={() => void props.copyDiagnosticSummary()}>Copy Diagnostic Summary</button>
              </div>
              {props.readinessResult ? (
                <div className={`readiness-result ${props.readinessResult.status === "Ready" ? "ready" : "needs-attention"}`}>
                  <strong>{props.readinessResult.status}</strong>
                  {props.readinessResult.checks.map((check) => <span key={check.name}>{check.ok ? "OK" : "Needs attention"} · {check.name}: {check.message}</span>)}
                </div>
              ) : <p className="muted">No readiness check run yet.</p>}
              {props.diagnosticSummary ? <pre className="diagnostic-preview">{props.diagnosticSummary}</pre> : null}
            </div> : null}
            {settingsTab === "advanced" ? <div className="panel">
              <h2>Session Data</h2>
              <p className="panel-subtitle">Open, export, or delete local meeting data stored on this laptop.</p>
              <div className="settings-form-grid session-management-grid">
                <label>Session
                  <select value={props.selectedManagedSessionId} onChange={(event) => props.setSelectedManagedSessionId(event.target.value)}>
                    {props.sessionManagement?.sessions.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                  </select>
                </label>
                <button className="secondary-button" onClick={() => void props.reloadSessionManagement()}>Refresh</button>
                <button onClick={() => selectedManagedSession && void props.openManagedSession(selectedManagedSession.id)} disabled={!selectedManagedSession}>Open</button>
                <button className="secondary-button" onClick={() => selectedManagedSession && void props.exportManagedSession(selectedManagedSession.id)} disabled={!selectedManagedSession}>Export</button>
                <button className="danger-button" onClick={() => selectedManagedSession && void props.deleteManagedSession(selectedManagedSession.id)} disabled={!selectedManagedSession}>Delete</button>
                <button className="danger-button" onClick={() => void props.deleteAllSessions()} disabled={!props.sessionManagement?.sessions.length}>Delete all</button>
              </div>
              {selectedManagedSession ? (
                <div className="debug-grid">
                  <span>Created <b>{selectedManagedSession.createdAt}</b></span>
                  <span>Mode <b>{selectedManagedSession.mode}</b></span>
                  <span>Transcript <b>{selectedManagedSession.stats.transcriptCount}</b></span>
                  <span>Actions <b>{selectedManagedSession.stats.actionCount}</b></span>
                  <span>Summary <b>{selectedManagedSession.stats.hasSummary ? "yes" : "no"}</b></span>
                  <span>Storage <b>{formatBytes(props.sessionManagement?.storageSizeBytes ?? 0)}</b></span>
                </div>
              ) : <p className="muted">No saved sessions found.</p>}
            </div> : null}
            {settingsTab === "advanced" ? <div className="panel">
              <h2>Export & Storage Diagnostics</h2>
              <p className="panel-subtitle">Portable path resolution and last export status. Secrets are not shown.</p>
              <div className="button-row">
                <button className="secondary-button" onClick={() => void props.openExportFolder()}>Open export folder</button>
              </div>
              <div className="debug-grid">
                <span>Storage dir <b>{props.settingsSnapshot?.diagnostics.runtime.storageDir ?? "loading"}</b></span>
                <span>Storage exists <b>{props.settingsSnapshot?.diagnostics.runtime.storageDirExists ? "true" : "false"}</b></span>
                <span>Export dir <b>{props.settingsSnapshot?.diagnostics.runtime.exportDir ?? "loading"}</b></span>
                <span>Export exists <b>{props.settingsSnapshot?.diagnostics.runtime.exportDirExists ? "true" : "false"}</b></span>
                <span>Database <b>{props.settingsSnapshot?.diagnostics.runtime.databasePath ?? "loading"}</b></span>
                <span>DB exists <b>{props.settingsSnapshot?.diagnostics.runtime.databaseExists ? "true" : "false"}</b></span>
                <span>WAL exists <b>{props.settingsSnapshot?.diagnostics.runtime.walExists ? "true" : "false"}</b></span>
                <span>SHM exists <b>{props.settingsSnapshot?.diagnostics.runtime.shmExists ? "true" : "false"}</b></span>
                <span>Memory key exists <b>{props.settingsSnapshot?.diagnostics.runtime.memoryKeyExists ? "true" : "false"}</b></span>
                <span>Last export status <b>{props.settingsSnapshot?.diagnostics.runtime.lastExportStatus ?? "none"}</b></span>
                <span>Last export path <b>{props.settingsSnapshot?.diagnostics.runtime.lastExportPath || "none"}</b></span>
                <span>Last export error <b>{props.settingsSnapshot?.diagnostics.runtime.lastExportError || "none"}</b></span>
              </div>
              {props.settingsSnapshot?.diagnostics.runtime.pathWarnings.length ? (
                <div className="warning-card">
                  Configured export/storage path was unavailable; using default app data path.
                  {props.settingsSnapshot.diagnostics.runtime.pathWarnings.map((warning) => <small key={warning}>{warning}</small>)}
                </div>
              ) : null}
            </div> : null}
            {settingsTab === "advanced" ? <div className="panel">
              <h2>Provider Health</h2>
              <p className="panel-subtitle">Checks Home Qwen, fallback availability, ASR providers, and mock status.</p>
              {props.providerHealth ? <ProviderHealthView health={props.providerHealth} /> : <p className="muted">Click Check Providers.</p>}
            </div> : null}
            {settingsTab === "advanced" ? <div className="panel model-diagnostics-panel">
              <div className="panel-header">
                <div>
                  <h2>Model Diagnostics</h2>
                  <p className="panel-subtitle">Raw parser details stay here instead of the Live meeting UI.</p>
                </div>
                <button className="secondary-button" onClick={() => navigator.clipboard.writeText(JSON.stringify(props.settingsSnapshot?.diagnostics.model ?? {}, null, 2))}>Copy debug details</button>
              </div>
              <div className="debug-grid">
                <span>Task <b>{props.settingsSnapshot?.diagnostics.model.lastModelTaskType || "none"}</b></span>
                <span>Provider <b>{props.settingsSnapshot?.diagnostics.model.lastProviderId || "none"}</b></span>
                <span>Result <b>{props.settingsSnapshot?.diagnostics.model.resultSource || "none"}</b></span>
                <span>Updated <b>{props.settingsSnapshot?.diagnostics.model.updatedAt ? formatClock(props.settingsSnapshot.diagnostics.model.updatedAt) : "none"}</b></span>
                <span>Model error <b>{props.settingsSnapshot?.diagnostics.model.lastModelError || "none"}</b></span>
              </div>
              <details className="raw-debug-details">
                <summary>Raw parser error</summary>
                <pre>{props.settingsSnapshot?.diagnostics.model.lastRawParserError || "No raw parser error recorded."}</pre>
              </details>
            </div> : null}
            {settingsTab === "audio" ? <div className="panel asr-test-panel">
              <div className="panel-header">
                <div>
                  <h2>Audio File ASR Test</h2>
                  <p className="panel-subtitle">Transcribe one selected file for testing outside live capture.</p>
                </div>
                <label className="checkbox-label"><input type="checkbox" checked={props.autoAnalyzeAfterAsr} onChange={(event) => props.setAutoAnalyzeAfterAsr(event.target.checked)} /> Auto analyze after ASR</label>
              </div>
              <div className="settings-form-grid">
                <button onClick={() => void props.chooseAudioFile()}>Choose Audio File</button>
                <span className="file-name">{props.selectedAudioFile?.name ?? "No audio file selected"}</span>
                <ASRProviderSelect value={props.asrProvider} localAsrEnabled={props.localAsrEnabled} onChange={props.setAsrProvider} />
                <LanguageSelect value={props.asrLanguage} onChange={props.setAsrLanguage} />
                <label>Speaker
                  <select value={props.asrSpeaker} onChange={(event) => props.setAsrSpeaker(event.target.value as Speaker)}>
                    <option value="remote">remote</option>
                    <option value="user">user</option>
                  </select>
                </label>
                <button onClick={() => void props.transcribeAudioFile()} disabled={!props.selectedAudioFile}>Transcribe Audio</button>
              </div>
              {props.asrError ? <p className="error-text">{props.asrError}</p> : null}
            </div> : null}
            {settingsTab === "audio" ? <div className="panel">
              <h2>Audio Devices</h2>
              <p className="panel-subtitle">Checks capture devices exposed to the Windows sidecar.</p>
              <button disabled={Boolean(props.diagnosticBusy)} onClick={() => void props.listAudioDevices()}>Check audio devices</button>
              {props.audioDevices.length ? <div className="device-list">{props.audioDevices.map((device) => <span key={device.id}>{device.kind}: {device.name}</span>)}</div> : <p className="muted">No device list loaded.</p>}
            </div> : null}
            {settingsTab === "advanced" ? <div className="panel">
              <h2>Debug Status</h2>
              <p className="panel-subtitle">Live queue and last-result state for troubleshooting.</p>
              <div className="button-row">
                <button className="secondary-button" onClick={props.resetLiveLayoutSettings}>Reset Live layout</button>
              </div>
              <div className="debug-grid">
                <span>Live status <b>{props.liveAudioStatus}</b></span>
                <span>Capturing <b>{props.liveCapturing ? "yes" : "no"}</b></span>
                <span>ASR queue <b>{props.liveQueueLength}/{props.liveMaxQueue}</b></span>
                <span>Analysis <b>{props.liveAnalysisStatus}</b></span>
                <span>Last ASR <b>{props.lastAsrStatus}</b></span>
                <span>ASR provider/model <b>{props.lastAsrProviderModel || "none"}</b></span>
                <span>Last ASR time <b>{props.lastAsrAt ? formatClock(props.lastAsrAt) : "none"}</b></span>
                <span>Last analysis <b>{props.lastAnalysisAt ? formatClock(props.lastAnalysisAt) : "none"}</b></span>
                <span>Last chunk <b>{props.lastChunkText}</b></span>
                <span>Transcript source <b>{props.lastTranscriptSource}</b></span>
                <span>Last result <b>{props.lastResultSource}</b></span>
                <span>ASR preview <b>{props.lastLiveAsrResult || "none"}</b></span>
                <span>ASR error <b>{props.lastAsrError || "none"}</b></span>
                <span>Analysis error <b>{props.lastAnalysisError || "none"}</b></span>
                <span>Last error <b>{props.liveError || "none"}</b></span>
              </div>
            </div> : null}
            {settingsTab === "advanced" ? <div className="panel live-events-panel">
              <h2>Live Pipeline Events</h2>
              <p className="panel-subtitle">Last 20 capture, ASR, transcript, queue, and Home Qwen lifecycle events.</p>
              {props.livePipelineEvents.length ? (
                <div className="live-event-list">
                  {props.livePipelineEvents.slice().reverse().map((event, index) => (
                    <div className={`live-event-row ${event.error ? "has-error" : ""}`} key={`${event.timestamp}-${event.name}-${index}`}>
                      <time>{formatClock(event.timestamp)}</time>
                      <strong>{event.name}</strong>
                      <span>{event.source ?? "app"}{typeof event.queueLength === "number" ? ` · queue ${event.queueLength}` : ""}</span>
                      <p>{event.error ? `${event.message}: ${event.error}` : event.message}</p>
                    </div>
                  ))}
                </div>
              ) : <p className="muted">No live pipeline events yet.</p>}
            </div> : null}
          </div>
        </section> : null}
      </section>
    </div>
  );
}

function ASRProviderSelect({ value, onChange, localAsrEnabled, disabled = false, compact = false }: { value: ASRProviderId; onChange: (value: ASRProviderId) => void; localAsrEnabled: boolean; disabled?: boolean; compact?: boolean }) {
  return (
    <label className={compact ? "control-field" : undefined}><span>ASR provider</span>
      <select value={value} onChange={(event) => onChange(event.target.value as ASRProviderId)} disabled={disabled}>
        <option value="groq-whisper-large-v3-turbo">Groq turbo</option>
        <option value="openai-gpt-transcribe">OpenAI GPT Transcribe · USD 100/mo limit</option>
        <option value="groq-whisper-large-v3">Groq large v3</option>
        <option value="local-qwen3-asr" disabled={!localAsrEnabled}>Local Qwen3-ASR {localAsrEnabled ? "" : "disabled"}</option>
      </select>
    </label>
  );
}

function LanguageSelect({ value, onChange, disabled = false }: { value: ASRLanguage; onChange: (value: ASRLanguage) => void; disabled?: boolean }) {
  return (
    <label>Language
      <select value={value} onChange={(event) => onChange(event.target.value as ASRLanguage)} disabled={disabled}>
        <option value="auto">auto</option>
        <option value="en">en</option>
        <option value="zh">zh</option>
      </select>
    </label>
  );
}

function ProviderHealthView({ health }: { health: ProviderHealthResponse }) {
  return (
    <div className="health-grid">
      {[...health.llm, ...health.asr].map((item) => (
        <div className={`health-row ${item.ok ? "ok" : "fail"}`} key={item.providerId}>
          <strong>{item.providerId}</strong>
          <span>{item.ok ? "ok" : "fail"}</span>
          <span>{item.latencyMs !== undefined ? `${item.latencyMs} ms` : "no latency"}</span>
          <small>{item.message ?? ""}</small>
        </div>
      ))}
    </div>
  );
}

function MiniMeter({ label, level, enabled }: { label: string; level: number; enabled: boolean }) {
  const width = Math.round(Math.min(1, level * 8) * 100);
  return (
    <div className={`mini-meter ${enabled ? "enabled" : "disabled"}`}>
      <span>{label}</span>
      <div><i style={{ width: `${width}%` }} /></div>
    </div>
  );
}

function settingsDraftFromSnapshot(snapshot: SettingsSnapshot): SettingsDraft {
  return {
    defaultMode: snapshot.diagnostics.meeting.defaultMode,
    homeQwenBaseUrl: snapshot.diagnostics.homeQwen.baseUrl,
    homeQwenApiKey: "",
    homeQwenModel: snapshot.diagnostics.homeQwen.model,
    homeQwenTimeoutMs: snapshot.diagnostics.homeQwen.timeoutMs,
    groqApiKey: "",
    groqAsrModel: snapshot.diagnostics.groqAsr.defaultModel,
    groqAsrTimeoutMs: snapshot.diagnostics.groqAsr.timeoutMs,
    localAsrEnabled: snapshot.diagnostics.localAsr.enabled,
    localAsrBaseUrl: snapshot.diagnostics.localAsr.baseUrl,
    localAsrApiKey: "",
    localAsrModel: snapshot.diagnostics.localAsr.model,
    localAsrTimeoutMs: snapshot.diagnostics.localAsr.timeoutMs,
    audioChunkSeconds: snapshot.diagnostics.audioCapture.chunkSeconds,
    audioOverlapMs: snapshot.diagnostics.audioCapture.overlapMs,
    audioVadEnabled: snapshot.diagnostics.audioCapture.vadEnabled,
    audioVadRmsThreshold: snapshot.diagnostics.audioCapture.vadRmsThreshold,
    audioForceChunk: snapshot.diagnostics.audioCapture.forceChunk,
    audioTempDir: snapshot.diagnostics.audioCapture.tempDir,
    saveAudioDebug: snapshot.diagnostics.audioCapture.saveAudioDebug,
    liveAsrMaxQueue: snapshot.diagnostics.audioCapture.maxQueueLength,
    storageDir: snapshot.diagnostics.storageExport.storageDir,
    exportDir: snapshot.diagnostics.storageExport.exportDir,
    verboseLogs: false,
  };
}

function settingsPayloadFromDraft(draft: SettingsDraft) {
  return {
    meeting: {
      defaultMode: draft.defaultMode,
    },
    homeQwen: {
      baseUrl: draft.homeQwenBaseUrl,
      ...(draft.homeQwenApiKey.trim() ? { apiKey: draft.homeQwenApiKey.trim() } : {}),
      model: draft.homeQwenModel,
      timeoutMs: draft.homeQwenTimeoutMs,
    },
    groqAsr: {
      ...(draft.groqApiKey.trim() ? { apiKey: draft.groqApiKey.trim() } : {}),
      defaultModel: draft.groqAsrModel,
      timeoutMs: draft.groqAsrTimeoutMs,
    },
    localAsr: {
      enabled: draft.localAsrEnabled,
      baseUrl: draft.localAsrBaseUrl,
      ...(draft.localAsrApiKey.trim() ? { apiKey: draft.localAsrApiKey.trim() } : {}),
      model: draft.localAsrModel,
      timeoutMs: draft.localAsrTimeoutMs,
    },
    audioCapture: {
      chunkSeconds: draft.audioChunkSeconds,
      overlapMs: draft.audioOverlapMs,
      vadEnabled: draft.audioVadEnabled,
      vadRmsThreshold: draft.audioVadRmsThreshold,
      forceChunk: draft.audioForceChunk,
      tempDir: draft.audioTempDir,
      saveAudioDebug: draft.saveAudioDebug,
      maxQueueLength: draft.liveAsrMaxQueue,
    },
    storageExport: {
      storageDir: draft.storageDir,
      exportDir: draft.exportDir,
    },
    debug: {
      verboseLogs: draft.verboseLogs,
    },
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function normalizeProviderOptions(response: ProviderListResponse): ProviderOption[] {
  const options: ProviderOption[] = [];
  const ids = new Set<LLMProviderId>();
  for (const provider of response.providers) {
    if (provider.id === "mock-llm" && !response.mockEnabled) continue;
    if (!ids.has(provider.id)) {
      ids.add(provider.id);
      options.push({ id: provider.id, label: provider.label });
    }
  }
  if (!ids.has("home-qwen-llamacpp")) options.unshift({ id: "home-qwen-llamacpp", label: "Home Qwen via llama.cpp" });
  if (!ids.has("auto")) options.push({ id: "auto", label: "Auto" });
  return options;
}

function defaultCapturePreset(mode: ESCopilotMode): CapturePreset {
  if (mode === "general" || mode === "doctor") return "in-person";
  return "video-meeting";
}

function preferredMeetingAsr(mode: ESCopilotMode, localEnabled: boolean): ASRProviderId {
  const saved = mode === "general" ? localStorage.getItem("meetingAsr") : null;
  if (saved === "openai-gpt-transcribe" || saved === "groq-whisper-large-v3" || (saved === "local-qwen3-asr" && localEnabled)) return saved;
  return defaultASRProvider(mode, localEnabled);
}

function formatSource(output: ModelTaskResponse, selectedProvider: LLMProviderId): string {
  if (!output.resultSource) return `Waiting: ${shortProviderLabel(selectedProvider)}`;
  if (output.resultSource === "provider") return `Result from ${shortProviderLabel(output.providerId ?? selectedProvider)}`;
  if (output.resultSource === "provider_partial") return `Partial result from ${shortProviderLabel(output.providerId ?? selectedProvider)}`;
  if (output.resultSource === "mock") return `Mock result from ${output.providerId ?? "mock-llm"}`;
  return "AI update failed";
}

function formatHistorySource(item: SummaryHistoryItem): string {
  if (item.resultSource === "provider") return `Result from ${shortProviderLabel((item.providerId ?? "home-qwen-llamacpp") as LLMProviderId)}`;
  if (item.resultSource === "provider_partial") return `Partial result from ${shortProviderLabel((item.providerId ?? "home-qwen-llamacpp") as LLMProviderId)}`;
  return item.resultSource || item.providerId || "Unknown result";
}

function shortProviderLabel(provider: LLMProviderId): string {
  if (provider === "codex-app-server" || provider === "omniroute") return "Codex / ChatGPT";
  if (provider === "home-qwen-llamacpp") return "Home Qwen";
  if (provider === "online-api") return "Online API";
  if (provider === "mock-llm") return "Mock (development)";
  return provider;
}

function shortAsrLabel(provider: ASRProviderId): string {
  if (provider === "openai-gpt-transcribe") return "OpenAI Transcribe";
  if (provider === "groq-whisper-large-v3-turbo") return "Groq turbo";
  if (provider === "groq-whisper-large-v3") return "Groq large";
  if (provider === "local-qwen3-asr") return "Local ASR";
  return provider;
}

function statusDotState(status: LiveAudioStatus, analysisStatus: string, capturing: boolean): "idle" | "capture" | "work" | "error" {
  if (status === "error" || analysisStatus === "error") return "error";
  if (status === "transcribing" || status === "analyzing" || analysisStatus === "running" || analysisStatus === "pending") return "work";
  if (capturing || status === "capturing" || status === "chunking") return "capture";
  return "idle";
}

function liveDisplayStatus(status: LiveAudioStatus, analysisStatus: string, capturing: boolean): string {
  if (status === "error" || analysisStatus === "error") return "Error";
  if (status === "transcribing") return "Transcribing";
  if (status === "analyzing" || analysisStatus === "running") return "Analyzing";
  if (capturing || status === "capturing" || status === "chunking") return "Capturing";
  if (status === "starting") return "Starting";
  if (status === "stopping") return "Stopping";
  return "Idle";
}

function mergeModelTaskOutput(previous: ModelTaskResponse, incoming: ModelTaskResponse, taskType: TaskType): ModelTaskResponse {
  if (incoming.resultSource === "fallback") {
    return {
      ...previous,
      providerId: incoming.providerId,
      resultSource: incoming.resultSource,
      providerError: friendlyTaskFailure(taskType, incoming.providerError),
    };
  }
  return {
    ...previous,
    ...incoming,
    summary_zh: incoming.summary_zh?.trim() ? incoming.summary_zh : previous.summary_zh,
    summary_en: incoming.summary_en?.trim() ? incoming.summary_en : previous.summary_en,
    session_summary_zh: incoming.session_summary_zh?.trim() ? incoming.session_summary_zh : previous.session_summary_zh,
    session_summary_en: incoming.session_summary_en?.trim() ? incoming.session_summary_en : previous.session_summary_en,
    key_terms: incoming.key_terms?.length ? incoming.key_terms : previous.key_terms,
    key_points_zh: incoming.key_points_zh?.length ? incoming.key_points_zh : previous.key_points_zh,
    decisions_made: incoming.decisions_made?.length ? incoming.decisions_made : previous.decisions_made,
    unresolved_questions: incoming.unresolved_questions?.length ? incoming.unresolved_questions : previous.unresolved_questions,
    risks: incoming.risks?.length ? incoming.risks : previous.risks,
    action_items: incoming.action_items?.length ? incoming.action_items : previous.action_items,
    followup_email_en: incoming.followup_email_en?.trim() ? incoming.followup_email_en : previous.followup_email_en,
    followup_email_zh: incoming.followup_email_zh?.trim() ? incoming.followup_email_zh : previous.followup_email_zh,
    risk_level: shouldKeepPreviousRisk(previous, incoming, taskType) ? previous.risk_level : incoming.risk_level,
    risk_notes_zh: incoming.risk_notes_zh?.trim() ? incoming.risk_notes_zh : previous.risk_notes_zh,
    reply_options: incoming.reply_options?.length ? incoming.reply_options : previous.reply_options,
    providerError: incoming.providerError ? friendlyLiveError(incoming.providerError) : undefined,
  };
}

function shouldKeepPreviousRisk(previous: ModelTaskResponse, incoming: ModelTaskResponse, taskType: TaskType): boolean {
  if (!previous.risk_notes_zh && !previous.key_terms.length) return false;
  if (taskType === "reply_options" || taskType === "segment_translation") return true;
  return incoming.risk_level === "none" && !incoming.risk_notes_zh?.trim() && !incoming.key_terms?.length;
}

function friendlyModelStatus(taskType: TaskType, result: ModelTaskResponse): string {
  if (result.resultSource === "fallback") return friendlyTaskFailure(taskType, result.providerError);
  if (result.resultSource === "provider_partial") return taskType === "reply_options" ? "AI replies partially updated" : "AI result partially updated";
  return `Result from ${result.providerId ?? "home-qwen-llamacpp"}`;
}

function friendlyTaskFailure(taskType: TaskType, reason?: string): string {
  const text = friendlyLiveError(reason ?? "");
  if (text.includes("timeout")) return "AI timeout. Previous result kept.";
  if (taskType === "reply_options") return "AI reply generation had a formatting issue. Keeping previous replies.";
  if (taskType === "background_explanation") return "Risk update failed; previous result kept.";
  if (taskType === "segment_translation") return "Translation pending...";
  if (taskType === "meeting_summary") return "Summary generation failed. Please regenerate.";
  return "Current meaning update failed. Retrying on next transcript.";
}

function friendlyLiveError(message: string): string {
  const text = message.trim();
  if (!text) return "";
  if (/GROQ_API_KEY|Groq API key is not configured/i.test(text)) return "Groq key missing. Add a key in Provider Setup.";
  if (/Groq rejected|Groq.*HTTP (401|403)/i.test(text)) return "Groq rejected the key. Replace it in Provider Setup.";
  if (/Groq.*(?:429|rate limit)/i.test(text)) return "Groq rate limit reached. Retry later.";
  if (/Groq could not be reached/i.test(text)) return "Cannot reach Groq. Check your network and retry.";
  if (/OPENAI_API_KEY/i.test(text)) return "OpenAI key missing. Configure OPENAI_API_KEY or choose Groq.";
  if (/budget reached|UTC month reserved/i.test(text)) return "Monthly OpenAI audio limit reached. Stop and switch to Groq or local ASR.";
  if (/budget unavailable/i.test(text)) return "Cannot verify the OpenAI budget. No upload was sent.";
  if (/timeout|timed out|abort/i.test(text)) return "AI timeout. Previous result kept.";
  if (/invalid model json|zod|parse failed|unterminated|unexpected end|validation|schema|stack|raw model/i.test(text)) return "AI formatting issue. Previous result kept.";
  if (/sidecar|WASAPI|device|dotnet|microphone/i.test(text)) return "Audio capture unavailable. Check audio devices in Settings.";
  if (/ASR|Groq|transcrib/i.test(text)) return "Transcription failed. Check ASR configuration in Settings.";
  return friendlyUiError(text, "Live update");
}

function formatSegmentTime(segment: TranscriptSegment): string {
  if (segment.startMs === undefined) return "";
  const start = Math.round(segment.startMs / 1000);
  const end = segment.endMs === undefined ? "" : `-${Math.round(segment.endMs / 1000)}s`;
  return `[${start}s${end}] `;
}

function formatClock(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function appendUniqueSegments(existing: TranscriptSegment[], incoming: TranscriptSegment[]): TranscriptSegment[] {
  const ids = new Set(existing.map((segment) => segment.id));
  const next = [...existing];
  for (const segment of incoming) {
    if (ids.has(segment.id)) continue;
    ids.add(segment.id);
    next.push(segment);
  }
  return next;
}

function appendUniqueSummaryHistory(existing: SummaryHistoryItem[], incoming: SummaryHistoryItem[]): SummaryHistoryItem[] {
  const ids = new Set(existing.map((item) => item.id));
  const next = [...existing];
  for (const item of incoming) {
    if (ids.has(item.id)) continue;
    ids.add(item.id);
    next.push(item);
  }
  return next.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function mergeTranslatedSegments(existing: TranscriptSegment[], translated: TranscriptSegment[]): TranscriptSegment[] {
  const translatedById = new Map(translated.map((segment) => [segment.id, segment]));
  return existing.map((segment) => {
    const update = translatedById.get(segment.id);
    return update ? { ...segment, zhTranslation: update.zhTranslation } : segment;
  });
}

function isLiveTranscriptSegment(segment: TranscriptSegment): boolean {
  return segment.source === "groq" || segment.source === "openai" || segment.source === "system-loopback" || segment.source === "microphone";
}

function segmentBadges(segment: TranscriptSegment): string[] {
  if (segment.source === "manual") return ["manual"];
  if (segment.source === "groq") return ["groq", "live"];
  if (segment.source === "openai") return ["openai", "live"];
  if (segment.source === "imported") return ["file"];
  if (isLiveTranscriptSegment(segment)) return ["live"];
  return [];
}

function sessionSummaryHasContent(summary: SessionSummaryRecord | null): boolean {
  return Boolean(
    summary
    && (
      summary.sessionSummaryZh.trim()
      || summary.sessionSummaryEn?.trim()
      || summary.keyPointsZh.length
      || summary.decisions?.length
      || summary.decisionsMade.length
      || summary.unresolvedQuestionItems?.length
      || summary.unresolvedQuestions.length
      || summary.riskItems?.length
      || summary.risks.length
      || summary.tasks?.length
      || summary.actionItems.length
    ),
  );
}

function speakerLabel(speaker: Speaker): string {
  if (speaker === "user") return "我方";
  if (speaker === "remote") return "对方";
  if (speaker === "unknown") return "未知";
  return "系统";
}

function speakerClass(speaker: Speaker): string {
  return speaker === "user" ? "user" : speaker === "remote" ? "remote" : "unknown";
}

function shortenText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trim()}...`;
}

function detectLanguage(text: string): "en" | "zh" | "mixed" | "unknown" {
  const hasZh = /[\u4e00-\u9fff]/.test(text);
  const hasEn = /[a-zA-Z]/.test(text);
  if (hasZh && hasEn) return "mixed";
  if (hasZh) return "zh";
  if (hasEn) return "en";
  return "unknown";
}

function defaultMeetingGoal(mode: ESCopilotMode): string {
  switch (mode) {
    case "builder": return "Understand cost, timing, variation, and written approval before agreement.";
    case "lawyer": return "Understand legal advice, risk, deadlines, and request written advice for important points.";
    case "accountant": return "Understand tax/accounting impact and request written explanation for important points.";
    case "doctor": return "Understand diagnosis, tests, medication, dosage, side effects, and follow-up.";
    case "court-safe": return "Manual notes only. Ask for repetition, translation, or lawyer help when needed.";
    default: return "Infer the topic from what people actually say and follow topic changes. Do not assume an industry.";
  }
}

function formatModeLabel(mode: ESCopilotMode): string {
  if (mode === "court-safe") return "Court Safe";
  return mode.charAt(0).toUpperCase() + mode.slice(1);
}

function defaultSessionTitle(mode: ESCopilotMode): string {
  return `E&S Copilot ${formatModeLabel(mode)} session`;
}

function loadLiveLayout(): LiveLayoutState {
  if (typeof localStorage === "undefined") return DEFAULT_LIVE_LAYOUT;
  try {
    const parsed = JSON.parse(localStorage.getItem(LIVE_LAYOUT_STORAGE_KEY) ?? "") as Partial<LiveLayoutState>;
    const dimension = (key: keyof LiveLayoutState) => typeof parsed?.[key] === "number" && Number.isFinite(parsed[key]) && parsed[key]! > 0 ? parsed[key]! : DEFAULT_LIVE_LAYOUT[key];
    return {
      transcriptWidth: dimension("transcriptWidth"),
      currentMeaningWidth: dimension("currentMeaningWidth"),
      riskWidth: dimension("riskWidth"),
      mainAreaHeight: dimension("mainAreaHeight"),
      replyDockHeight: dimension("replyDockHeight"),
    };
  } catch {
    return DEFAULT_LIVE_LAYOUT;
  }
}

function saveLiveLayout(layout: LiveLayoutState): void {
  if (typeof localStorage === "undefined") return;
  try { localStorage.setItem(LIVE_LAYOUT_STORAGE_KEY, JSON.stringify(layout)); } catch { /* Resizing still works if local storage is unavailable. */ }
}

function normalizeColumnLayout(layout: LiveLayoutState, gridWidth: number): LiveLayoutState {
  const [transcriptWidth = 280, currentMeaningWidth = 340, riskWidth = 240] = fitPanelSizes(
    [layout.transcriptWidth, layout.currentMeaningWidth, layout.riskWidth],
    [LIVE_LAYOUT_MIN.transcriptWidth, LIVE_LAYOUT_MIN.currentMeaningWidth, LIVE_LAYOUT_MIN.riskWidth],
    Math.floor(gridWidth - 16),
  );
  return { ...layout, transcriptWidth, currentMeaningWidth, riskWidth };
}

function normalizeRowLayout(layout: LiveLayoutState, availableHeight: number): LiveLayoutState {
  const [mainAreaHeight = 320, replyDockHeight = 140] = fitPanelSizes(
    [layout.mainAreaHeight, layout.replyDockHeight],
    [LIVE_LAYOUT_MIN.mainAreaHeight, LIVE_LAYOUT_MIN.replyDockHeight],
    Math.floor(availableHeight),
  );
  const maxDockHeight = Math.max(140, (mainAreaHeight + replyDockHeight) * 0.45);
  if (replyDockHeight > maxDockHeight) return { ...layout, mainAreaHeight: mainAreaHeight + replyDockHeight - maxDockHeight, replyDockHeight: maxDockHeight };
  return { ...layout, mainAreaHeight, replyDockHeight };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function stripTranslationSpeakerPrefix(value: string): string {
  return value
    .trim()
    .replace(/^(远程|对方|我方|用户|REMOTE|YOU|USER|Speaker|Remote speaker|Unknown)\s*[:：]\s*/i, "")
    .trim();
}

function summaryDisplayItems(
  preferred?: Array<{ zh?: string; en?: string }>,
  fallback?: string[],
): Array<{ zh?: string; en?: string }> {
  if (preferred?.length) return preferred.filter((item) => item.zh?.trim() || item.en?.trim());
  return (fallback ?? []).flatMap((item) => {
    const text = item.trim();
    return text ? [{ zh: text }] : [];
  });
}

function summaryTaskItems(
  preferred?: Array<{ task_zh?: string; task_en?: string; owner?: string; due_date?: string; status?: string }>,
  fallback?: Array<{ action_zh: string; action_en?: string; owner?: string; due_date?: string; status?: string }>,
): Array<{ task_zh?: string; task_en?: string; owner?: string; due_date?: string; status?: string }> {
  if (preferred?.length) return preferred.filter((item) => item.task_zh?.trim() || item.task_en?.trim());
  return (fallback ?? []).flatMap((item) => {
    if (!item.action_zh?.trim() && !item.action_en?.trim()) return [];
    return [{
      task_zh: item.action_zh,
      task_en: item.action_en,
      owner: item.owner,
      due_date: item.due_date,
      status: item.status,
    }];
  });
}

function selectSummaryText(summary: SessionSummaryRecord | null, language: SummaryLanguage): { text: string; fallback: boolean } {
  if (!summary) return { text: "", fallback: false };
  if (language === "zh") {
    return summary.sessionSummaryZh.trim()
      ? { text: summary.sessionSummaryZh, fallback: false }
      : { text: summary.sessionSummaryEn ?? "", fallback: Boolean(summary.sessionSummaryEn) };
  }
  return summary.sessionSummaryEn?.trim()
    ? { text: summary.sessionSummaryEn, fallback: false }
    : { text: summary.sessionSummaryZh, fallback: Boolean(summary.sessionSummaryZh) };
}

function selectBilingualText(item: { zh?: string; en?: string }, language: SummaryLanguage): { text: string; fallback: boolean } {
  if (language === "zh") {
    return item.zh?.trim() ? { text: item.zh, fallback: false } : { text: item.en ?? "", fallback: Boolean(item.en) };
  }
  return item.en?.trim() ? { text: item.en, fallback: false } : { text: item.zh ?? "", fallback: Boolean(item.zh) };
}

function selectTaskText(item: { task_zh?: string; task_en?: string }, language: SummaryLanguage): { text: string; fallback: boolean } {
  if (language === "zh") {
    return item.task_zh?.trim() ? { text: item.task_zh, fallback: false } : { text: item.task_en ?? "", fallback: Boolean(item.task_en) };
  }
  return item.task_en?.trim() ? { text: item.task_en, fallback: false } : { text: item.task_zh ?? "", fallback: Boolean(item.task_zh) };
}

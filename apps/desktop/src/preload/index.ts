import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { ASRProviderId, ESCopilotMode, Speaker, TaskRequest, LLMProviderId } from "@escopilot/shared";
import type { CopilotSnapshot, ReasoningAction, ReasoningSettings } from "@escopilot/shared";

type ASRLanguage = "auto" | "en" | "zh";

const api = {
  copilotGet: (): Promise<CopilotSnapshot> => ipcRenderer.invoke("copilot:get"),
  copilotActivate: (sessionId: string): Promise<CopilotSnapshot> => ipcRenderer.invoke("copilot:activate", sessionId),
  copilotQuery: (action: Exclude<ReasoningAction, "periodic">, query?: string): Promise<CopilotSnapshot> => ipcRenderer.invoke("copilot:query", { action, query }),
  copilotUpdateSession: (input: { title?: string; meetingGoalZh?: string; importantContext?: string; status?: "active" | "paused" | "ended"; provider?: LLMProviderId; confirmCloud?: boolean }) => ipcRenderer.invoke("copilot:updateSession", input),
  copilotSaveSettings: (settings: Partial<ReasoningSettings>): Promise<CopilotSnapshot> => ipcRenderer.invoke("copilot:settings", settings),
  copilotTest: (): Promise<CopilotSnapshot> => ipcRenderer.invoke("copilot:test"),
  copilotOverlay: () => ipcRenderer.invoke("copilot:overlay"),
  copilotSetup: () => ipcRenderer.invoke("copilot:setup"),
  onCopilotEvent: (callback: (snapshot: CopilotSnapshot) => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: CopilotSnapshot) => callback(snapshot);
    ipcRenderer.on("copilot:event", listener);
    return () => { ipcRenderer.removeListener("copilot:event", listener); };
  },
  health: () => ipcRenderer.invoke("health"),
  listProviders: () => ipcRenderer.invoke("providers:list"),
  providerHealth: () => ipcRenderer.invoke("providers:health"),
  testHomeChat: () => ipcRenderer.invoke("providers:testHomeChat"),
  chooseAudioFile: () => ipcRenderer.invoke("audio:chooseFile"),
  listAudioDevices: () => ipcRenderer.invoke("audio:listDevices"),
  startAudioCapture: (input: {
    sessionId: string;
    sources: Array<"system" | "mic">;
    chunkSeconds?: number;
    overlapMs?: number;
    asrProviderId: ASRProviderId;
    language: ASRLanguage;
    autoAnalyze: boolean;
    vadEnabled?: boolean;
  }) => ipcRenderer.invoke("audio:startCapture", input),
  stopAudioCapture: () => ipcRenderer.invoke("audio:stopCapture"),
  getAudioStatus: () => ipcRenderer.invoke("audio:getStatus"),
  getLivePipelineEvents: () => ipcRenderer.invoke("audio:getPipelineEvents"),
  ackTranscriptUiUpdated: (input: { segmentIds: string[]; queueLength: number }) => ipcRenderer.invoke("audio:ackTranscriptUiUpdated", input),
  onAudioEvent: (callback: (event: unknown) => void) => {
    const listener = (_event: IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on("audio:event", listener);
    return () => { ipcRenderer.removeListener("audio:event", listener); };
  },
  getSettings: () => ipcRenderer.invoke("settings:get"),
  testGroqConnection: (): Promise<{ configured: boolean; ok: boolean; message: string; latencyMs: number; statusCode?: number }> => ipcRenderer.invoke("settings:testGroq"),
  saveSettings: (input: unknown) => ipcRenderer.invoke("settings:save", input),
  openDataFolder: () => ipcRenderer.invoke("settings:openDataFolder"),
  openLogsFolder: () => ipcRenderer.invoke("settings:openLogsFolder"),
  openExportFolder: () => ipcRenderer.invoke("settings:openExportFolder"),
  copyDiagnosticSummary: (input: { mode: ESCopilotMode; captureStatus: string; asrProvider: ASRProviderId; llmProvider: string }) => ipcRenderer.invoke("diagnostics:summary", input),
  runReadinessCheck: (input: { mode: ESCopilotMode; asrProvider: ASRProviderId; llmProvider: string }) => ipcRenderer.invoke("diagnostics:readiness", input),
  createSession: (input: { mode: ESCopilotMode; title?: string; meetingGoalZh?: string }) => ipcRenderer.invoke("session:create", input),
  updateSessionMode: (input: { sessionId: string; mode: ESCopilotMode; title?: string; meetingGoalZh?: string }) => ipcRenderer.invoke("session:updateMode", input),
  listSessions: () => ipcRenderer.invoke("session:list"),
  listManagedSessions: () => ipcRenderer.invoke("session:managementList"),
  getSession: (id: string) => ipcRenderer.invoke("session:get", id),
  deleteSession: (id: string) => ipcRenderer.invoke("session:delete", id),
  deleteAllSessions: () => ipcRenderer.invoke("session:deleteAll"),
  exportFullSession: (id: string) => ipcRenderer.invoke("session:exportFull", id),
  confirmGroqAsrForSession: (sessionId: string) => ipcRenderer.invoke("session:confirmGroqAsr", sessionId),
  endSession: (input: { sessionId: string }) => ipcRenderer.invoke("session:end", input),
  generateSessionSummary: (input: { sessionId: string }) => ipcRenderer.invoke("session:generateSummary", input),
  exportSessionSummary: (input: { sessionId: string; format: "markdown" | "txt" | "html"; language?: "zh" | "en" }) => ipcRenderer.invoke("session:exportSummary", input),
  exportTimelineCsv: (input: { sessionId: string }) => ipcRenderer.invoke("session:exportTimelineCsv", input),
  exportAllSessions: (input: { format: "markdown" | "txt" | "html"; language?: "zh" | "en" }) => ipcRenderer.invoke("session:exportAll", input),
  emergencyExportCurrentSession: (input: { sessionId: string; language?: "zh" | "en" }) => ipcRenderer.invoke("session:emergencyExportCurrent", input),
  addManualTranscript: (input: { sessionId: string; speaker: Speaker; language: "en" | "zh" | "mixed" | "unknown"; text: string }) => ipcRenderer.invoke("transcript:addManual", input),
  retryTranscriptTranslation: (input: { sessionId: string; segmentId: string }) => ipcRenderer.invoke("transcript:retryTranslation", input),
  transcribeAudioFile: (input: { sessionId: string; filePath: string; providerId: ASRProviderId; language: ASRLanguage; speaker: Speaker }) => ipcRenderer.invoke("asr:transcribeFile", input),
  runTask: (request: TaskRequest) => ipcRenderer.invoke("model:runTask", request),
  suggestWriting: (input: { sessionId: string; text: string; provider: LLMProviderId }) => ipcRenderer.invoke("writing:suggest", input),
};
contextBridge.exposeInMainWorld("escopilot", api);
export type ESCopilotApi = typeof api;

export type ESCopilotMode = "builder" | "lawyer" | "accountant" | "doctor" | "court-safe" | "general";
export type Sensitivity = "normal" | "legal" | "medical" | "financial" | "court";

export type ASRProviderId = "groq-whisper-large-v3-turbo" | "groq-whisper-large-v3" | "local-qwen3-asr" | "openai-gpt-transcribe";
export type LLMProviderId = "home-qwen-llamacpp" | "codex-app-server" | "omniroute" | "online-api" | "auto" | "mock-llm";
export type TaskType = "realtime_summary" | "background_explanation" | "reply_options" | "meeting_summary" | "followup_email" | "segment_translation" | "writing_suggestions";
export type Speaker = "remote" | "user" | "unknown" | "system";

export interface AppSettings {
  defaultMode: ESCopilotMode;
  homeLlamaBaseUrl: string;
  homeLlamaApiKey: string;
  homeLlamaModel: string;
  homeLlamaSupportsThinkingToggle: boolean;
  homeLlamaTimeoutMs: number;
  onlineApiBaseUrl?: string;
  onlineApiKey?: string;
  onlineApiModel?: string;
  groqApiKey?: string;
  groqAsrModel: "whisper-large-v3-turbo" | "whisper-large-v3";
  groqAsrTimeoutMs: number;
  localAsrEnabled: boolean;
  localAsrBaseUrl: string;
  localAsrApiKey?: string;
  localAsrModel: string;
  localAsrTimeoutMs: number;
  storageDir: string;
  exportDir: string;
  cloudFallbackAllowed: boolean;
  mockEnabled: boolean;
  saveAudioDebug: boolean;
  asrTestFile?: string;
  audioChunkSeconds: number;
  audioOverlapMs: number;
  audioTempDir: string;
  audioVadEnabled: boolean;
  audioVadRmsThreshold: number;
  audioForceChunk: boolean;
  liveAsrMaxQueue: number;
  silentRmsThreshold: number;
  minTranscriptChars: number;
  reasoning?: import("./reasoning").ReasoningSettings;
}

export interface SessionRecord {
  id: string;
  title: string;
  mode: ESCopilotMode;
  sensitivity: Sensitivity;
  asrProvider: ASRProviderId;
  llmProvider: LLMProviderId;
  cloudAllowed: boolean;
  createdAt: string;
  updatedAt: string;
  meetingGoalZh?: string;
  rollingSummaryZh?: string;
  asrCloudConfirmedAt?: string;
  importantContext?: string;
  status?: "active" | "paused" | "ended";
  reasoningCloudConfirmedAt?: string;
}

export interface TranscriptSegment {
  id: string;
  sessionId: string;
  speaker: Speaker;
  source: "system-loopback" | "microphone" | "manual" | "imported" | "groq" | "openai";
  language: "en" | "zh" | "mixed" | "unknown";
  text: string;
  startMs?: number;
  endMs?: number;
  confidence?: number;
  zhTranslation?: string;
  createdAt: string;
}

export interface MemoryItem {
  id: string;
  sessionId: string;
  type: "preference" | "fact" | "risk" | "decision" | "deadline" | "glossary" | "note";
  contentZh: string;
  contentEn?: string;
  importance: number;
  sensitivity: Sensitivity;
  sourceSegmentId?: string;
  createdAt: string;
  expiresAt?: string;
}

export interface ActionItem {
  id: string;
  sessionId: string;
  owner: string;
  actionZh: string;
  actionEn?: string;
  dueDate?: string;
  status: "open" | "done" | "cancelled";
  createdAt: string;
}

export interface TaskRequest {
  sessionId: string;
  mode: ESCopilotMode;
  taskType: TaskType;
  provider?: LLMProviderId;
  allowCloudFallback?: boolean;
  allowThinking?: boolean;
  meetingGoalZh?: string;
  rollingSummaryZh?: string;
  recentTranscript: TranscriptSegment[];
  relevantMemory?: MemoryItem[];
  userInstruction?: string;
}

export interface KeyTermExplanation {
  term: string;
  explanation_zh: string;
  explanation_en?: string;
  suggested_question_en?: string;
  category?: "technical" | "business" | "legal" | "medical" | "accounting" | "general" | string;
}

export interface ReplyOption {
  label_zh: string;
  english: string;
  tone?: "clarify" | "conservative" | "neutral" | "firm" | "progress";
}

export interface ModelTaskResponse {
  summary_zh: string;
  summary_en?: string;
  session_summary_zh?: string;
  session_summary_en?: string;
  key_terms: KeyTermExplanation[];
  risk_level: "none" | "low" | "medium" | "high";
  risk_notes_zh: string;
  reply_options: ReplyOption[];
  key_points_zh?: string[];
  decisions?: Array<{ zh?: string; en?: string }>;
  tasks?: Array<{ task_zh?: string; task_en?: string; owner?: string; due_date?: string; status?: string }>;
  decisions_made?: string[];
  unresolved_questions?: Array<string | { zh?: string; en?: string }>;
  risks?: Array<string | { zh?: string; en?: string }>;
  action_items?: Array<{ action_zh: string; action_en?: string; owner?: string; due_date?: string; status?: string }>;
  followup_email_en?: string;
  followup_email_zh?: string;
  translations?: Array<{ segment_id: string; zh: string }>;
  providerId?: LLMProviderId;
  resultSource?: "provider" | "provider_partial" | "fallback" | "mock";
  providerError?: string;
}

export interface SummaryHistoryItem {
  id: string;
  sessionId: string;
  createdAt: string;
  providerId?: string;
  resultSource?: string;
  summary_zh: string;
  summary_en?: string;
  key_points_zh?: string[];
  key_points_en?: string[];
  risk_level?: "none" | "low" | "medium" | "high";
  risk_notes_zh?: string;
  risk_notes_en?: string;
  key_terms?: Array<{
    term: string;
    explanation_zh?: string;
    explanation_en?: string;
    suggested_question_en?: string;
    category?: string;
  }>;
  sourceTranscriptStartMs?: number;
  sourceTranscriptEndMs?: number;
  sourceTranscriptPreview?: string;
}

export interface ProviderHealth {
  providerId: string;
  ok: boolean;
  latencyMs?: number;
  message?: string;
}

export interface SessionSummaryRecord {
  id: string;
  sessionId: string;
  sessionSummaryZh: string;
  sessionSummaryEn?: string;
  keyPointsZh: string[];
  decisionsMade: string[];
  decisions?: Array<{ zh?: string; en?: string }>;
  unresolvedQuestions: string[];
  unresolvedQuestionItems?: Array<{ zh?: string; en?: string }>;
  risks: string[];
  riskItems?: Array<{ zh?: string; en?: string }>;
  actionItems: Array<{ action_zh: string; action_en?: string; owner?: string; due_date?: string; status?: string }>;
  tasks?: Array<{ task_zh?: string; task_en?: string; owner?: string; due_date?: string; status?: string }>;
  followupEmailEn?: string;
  followupEmailZh?: string;
  generatedAt: string;
  providerId?: LLMProviderId;
  resultSource?: "provider" | "provider_partial" | "fallback" | "mock";
}

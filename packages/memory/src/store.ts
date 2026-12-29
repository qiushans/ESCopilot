import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { defaultASRProvider, defaultCloudAllowed, defaultLLMProvider, modeToSensitivity, type ActionItem, type ASRProviderId, type ESCopilotMode, type MemoryItem, type SessionRecord, type SessionSummaryRecord, type SummaryHistoryItem, type TranscriptSegment } from "@escopilot/shared";
import { createTextCodec, type TextCodec } from "./crypto";
import type { MeetingContextState, LLMProviderId } from "@escopilot/shared";

export interface MemoryStoreOptions { dbPath: string; encryptionSecret?: string; }
function nowIso(): string { return new Date().toISOString(); }

export class MemoryStore {
  private db: Database.Database;
  private codec: TextCodec;
  private encryptionSecret?: string;
  constructor(options: MemoryStoreOptions) {
    mkdirSync(dirname(options.dbPath), { recursive: true });
    this.db = new Database(options.dbPath);
    this.encryptionSecret = options.encryptionSecret;
    this.codec = createTextCodec(options.encryptionSecret);
    this.migrate();
  }
  private migrate(): void {
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(`
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, mode TEXT NOT NULL, sensitivity TEXT NOT NULL, asr_provider TEXT NOT NULL, llm_provider TEXT NOT NULL, cloud_allowed INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, meeting_goal_zh TEXT, rolling_summary_zh TEXT);
CREATE TABLE IF NOT EXISTS transcript_segments (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, speaker TEXT NOT NULL, source TEXT NOT NULL, language TEXT NOT NULL, text TEXT NOT NULL, start_ms INTEGER, end_ms INTEGER, confidence REAL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_transcript_session_created ON transcript_segments(session_id, created_at);
CREATE TABLE IF NOT EXISTS memory_items (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, type TEXT NOT NULL, content_zh TEXT NOT NULL, content_en TEXT, importance INTEGER NOT NULL, sensitivity TEXT NOT NULL, source_segment_id TEXT, created_at TEXT NOT NULL, expires_at TEXT);
CREATE TABLE IF NOT EXISTS action_items (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, owner TEXT NOT NULL, action_zh TEXT NOT NULL, action_en TEXT, due_date TEXT, status TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS session_summaries (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, session_summary_zh TEXT NOT NULL, session_summary_en TEXT, key_points_zh TEXT NOT NULL, decisions_made TEXT NOT NULL, unresolved_questions TEXT NOT NULL, risks TEXT NOT NULL, action_items TEXT NOT NULL, followup_email_en TEXT, followup_email_zh TEXT, generated_at TEXT NOT NULL, provider_id TEXT, result_source TEXT);
CREATE TABLE IF NOT EXISTS live_summary_items (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, created_at TEXT NOT NULL, provider_id TEXT, result_source TEXT, summary_zh TEXT NOT NULL, summary_en TEXT, key_points_zh TEXT NOT NULL, key_points_en TEXT, risk_level TEXT, risk_notes_zh TEXT, risk_notes_en TEXT, key_terms_json TEXT, source_transcript_start_ms INTEGER, source_transcript_end_ms INTEGER, source_transcript_preview TEXT);
CREATE INDEX IF NOT EXISTS idx_live_summary_session_created ON live_summary_items(session_id, created_at);
CREATE TABLE IF NOT EXISTS reasoning_state (session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, state_json TEXT NOT NULL);
`);
    this.ensureColumn("sessions", "asr_cloud_confirmed_at", "TEXT");
    this.ensureColumn("sessions", "important_context", "TEXT");
    this.ensureColumn("sessions", "session_status", "TEXT NOT NULL DEFAULT 'active'");
    this.ensureColumn("sessions", "reasoning_cloud_confirmed_at", "TEXT");
    this.ensureColumn("transcript_segments", "zh_translation", "TEXT");
    this.ensureColumn("live_summary_items", "key_points_en", "TEXT");
    this.ensureColumn("live_summary_items", "risk_notes_en", "TEXT");
    this.ensureColumn("live_summary_items", "key_terms_json", "TEXT");
  }
  private ensureColumn(table: string, column: string, definition: string): void {
    const rows = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!rows.some((row) => row.name === column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
  createSession(input: { title?: string; mode: ESCopilotMode; meetingGoalZh?: string; localAsrEnabled?: boolean; asrProvider?: ASRProviderId }): SessionRecord {
    const now = nowIso();
    const session: SessionRecord = { id: randomUUID(), title: input.title || `${input.mode} meeting ${now.slice(0,19)}`, mode: input.mode, sensitivity: modeToSensitivity(input.mode), asrProvider: input.asrProvider ?? defaultASRProvider(input.mode, input.localAsrEnabled), llmProvider: defaultLLMProvider(input.mode), cloudAllowed: defaultCloudAllowed(input.mode), createdAt: now, updatedAt: now, meetingGoalZh: input.meetingGoalZh };
    this.db.prepare(`INSERT INTO sessions (id,title,mode,sensitivity,asr_provider,llm_provider,cloud_allowed,created_at,updated_at,meeting_goal_zh,rolling_summary_zh,asr_cloud_confirmed_at) VALUES (@id,@title,@mode,@sensitivity,@asrProvider,@llmProvider,@cloudAllowed,@createdAt,@updatedAt,@meetingGoalZh,@rollingSummaryZh,@asrCloudConfirmedAt)`).run({ ...session, cloudAllowed: session.cloudAllowed ? 1 : 0, meetingGoalZh: this.codec.encode(session.meetingGoalZh), rollingSummaryZh: null, asrCloudConfirmedAt: null });
    return session;
  }
  listSessions(limit = 50): SessionRecord[] { return (this.db.prepare(`SELECT * FROM sessions ORDER BY created_at DESC LIMIT ?`).all(limit) as any[]).map((r) => this.mapSession(r)); }
  getSession(id: string): SessionRecord | undefined { const row = this.db.prepare(`SELECT * FROM sessions WHERE id = ?`).get(id) as any; return row ? this.mapSession(row) : undefined; }
  updateSessionMode(input: { sessionId: string; mode: ESCopilotMode; title?: string; meetingGoalZh?: string; localAsrEnabled?: boolean; asrProvider?: ASRProviderId }): SessionRecord | undefined {
    const existing = this.getSession(input.sessionId);
    if (!existing) return undefined;
    const updatedAt = nowIso();
    const shouldUpdateTitle = input.title && isDefaultSessionTitle(existing.title, existing.mode);
    const title = shouldUpdateTitle ? input.title : existing.title;
    const meetingGoalZh = input.meetingGoalZh ?? existing.meetingGoalZh;
    const asrProvider = input.asrProvider ?? defaultASRProvider(input.mode, input.localAsrEnabled);
    this.db.prepare(`
      UPDATE sessions
      SET title = ?, mode = ?, sensitivity = ?, asr_provider = ?, llm_provider = ?, cloud_allowed = ?, meeting_goal_zh = ?, updated_at = ?
      WHERE id = ?
    `).run(
      title,
      input.mode,
      modeToSensitivity(input.mode),
      asrProvider,
      defaultLLMProvider(input.mode),
      defaultCloudAllowed(input.mode) ? 1 : 0,
      this.codec.encode(meetingGoalZh),
      updatedAt,
      input.sessionId,
    );
    return this.getSession(input.sessionId);
  }
  updateRollingSummary(sessionId: string, summaryZh: string): void { this.db.prepare(`UPDATE sessions SET rolling_summary_zh = ?, updated_at = ? WHERE id = ?`).run(this.codec.encode(summaryZh), nowIso(), sessionId); }
  updateSessionDetails(sessionId: string, input: { title?: string; meetingGoalZh?: string; importantContext?: string; status?: "active" | "paused" | "ended"; llmProvider?: LLMProviderId; reasoningCloudConfirmedAt?: string }): SessionRecord {
    const current = this.getSession(sessionId);
    if (!current) throw new Error("Session not found.");
    const next = { ...current, ...input };
    this.db.prepare(`UPDATE sessions SET title=?, meeting_goal_zh=?, important_context=?, session_status=?, llm_provider=?, reasoning_cloud_confirmed_at=?, updated_at=? WHERE id=?`).run(
      next.title, this.codec.encode(next.meetingGoalZh), this.codec.encode(next.importantContext), next.status ?? "active", next.llmProvider, next.reasoningCloudConfirmedAt ?? null, nowIso(), sessionId,
    );
    return this.getSession(sessionId)!;
  }
  saveReasoningState(state: MeetingContextState): void {
    this.db.prepare(`INSERT INTO reasoning_state(session_id,state_json) VALUES (?,?) ON CONFLICT(session_id) DO UPDATE SET state_json=excluded.state_json`).run(state.sessionId, this.codec.encode(JSON.stringify(state)));
  }
  getReasoningState(sessionId: string): MeetingContextState | undefined {
    const row = this.db.prepare(`SELECT state_json FROM reasoning_state WHERE session_id=?`).get(sessionId) as { state_json: string } | undefined;
    if (!row) return undefined;
    return JSON.parse(this.codec.decode(row.state_json) ?? "null") as MeetingContextState;
  }
  confirmGroqAsrForSession(sessionId: string): SessionRecord | undefined {
    const confirmedAt = nowIso();
    this.db.prepare(`UPDATE sessions SET asr_cloud_confirmed_at = ?, updated_at = ? WHERE id = ?`).run(confirmedAt, confirmedAt, sessionId);
    return this.getSession(sessionId);
  }
  addTranscript(input: Omit<TranscriptSegment, "id" | "createdAt"> & { id?: string; createdAt?: string }): TranscriptSegment { const segment: TranscriptSegment = { ...input, id: input.id ?? randomUUID(), createdAt: input.createdAt ?? nowIso() }; this.db.prepare(`INSERT INTO transcript_segments (id,session_id,speaker,source,language,text,start_ms,end_ms,confidence,zh_translation,created_at) VALUES (@id,@sessionId,@speaker,@source,@language,@text,@startMs,@endMs,@confidence,@zhTranslation,@createdAt)`).run({ ...segment, text: this.codec.encode(segment.text), startMs: segment.startMs ?? null, endMs: segment.endMs ?? null, confidence: segment.confidence ?? null, zhTranslation: this.codec.encode(segment.zhTranslation) }); return segment; }
  getRecentTranscript(sessionId: string, limit = 30): TranscriptSegment[] { return (this.db.prepare(`SELECT * FROM transcript_segments WHERE session_id = ? ORDER BY created_at DESC LIMIT ?`).all(sessionId, limit) as any[]).reverse().map((r) => this.mapTranscript(r)); }
  getTranscript(sessionId: string, limit = 5000): TranscriptSegment[] { return (this.db.prepare(`SELECT * FROM transcript_segments WHERE session_id = ? ORDER BY created_at ASC LIMIT ?`).all(sessionId, limit) as any[]).map((r) => this.mapTranscript(r)); }
  updateTranscriptTranslation(segmentId: string, zhTranslation: string): TranscriptSegment | undefined {
    this.db.prepare(`UPDATE transcript_segments SET zh_translation = ? WHERE id = ?`).run(this.codec.encode(zhTranslation), segmentId);
    const row = this.db.prepare(`SELECT * FROM transcript_segments WHERE id = ?`).get(segmentId) as any;
    return row ? this.mapTranscript(row) : undefined;
  }
  getSessionStats(sessionId: string): { transcriptCount: number; actionCount: number; hasSummary: boolean } {
    const transcript = this.db.prepare(`SELECT COUNT(*) AS count FROM transcript_segments WHERE session_id = ?`).get(sessionId) as { count: number };
    const actions = this.db.prepare(`SELECT COUNT(*) AS count FROM action_items WHERE session_id = ?`).get(sessionId) as { count: number };
    const summary = this.db.prepare(`SELECT COUNT(*) AS count FROM session_summaries WHERE session_id = ?`).get(sessionId) as { count: number };
    return { transcriptCount: transcript.count, actionCount: actions.count, hasSummary: summary.count > 0 };
  }
  addMemoryItem(input: Omit<MemoryItem, "id" | "createdAt"> & { id?: string; createdAt?: string }): MemoryItem { const item: MemoryItem = { ...input, id: input.id ?? randomUUID(), createdAt: input.createdAt ?? nowIso() }; this.db.prepare(`INSERT INTO memory_items (id,session_id,type,content_zh,content_en,importance,sensitivity,source_segment_id,created_at,expires_at) VALUES (@id,@sessionId,@type,@contentZh,@contentEn,@importance,@sensitivity,@sourceSegmentId,@createdAt,@expiresAt)`).run({ ...item, contentZh: this.codec.encode(item.contentZh), contentEn: this.codec.encode(item.contentEn), sourceSegmentId: item.sourceSegmentId ?? null, expiresAt: item.expiresAt ?? null }); return item; }
  getRelevantMemory(sessionId: string, limit = 12): MemoryItem[] { return (this.db.prepare(`SELECT * FROM memory_items WHERE session_id = ? ORDER BY importance DESC, created_at DESC LIMIT ?`).all(sessionId, limit) as any[]).map((r) => this.mapMemoryItem(r)); }
  addActionItem(input: Omit<ActionItem, "id" | "createdAt"> & { id?: string; createdAt?: string }): ActionItem { const item: ActionItem = { ...input, id: input.id ?? randomUUID(), createdAt: input.createdAt ?? nowIso() }; this.db.prepare(`INSERT INTO action_items (id,session_id,owner,action_zh,action_en,due_date,status,created_at) VALUES (@id,@sessionId,@owner,@actionZh,@actionEn,@dueDate,@status,@createdAt)`).run({ ...item, actionZh: this.codec.encode(item.actionZh), actionEn: this.codec.encode(item.actionEn), dueDate: item.dueDate ?? null }); return item; }
  addLiveSummaryItem(input: Omit<SummaryHistoryItem, "id" | "createdAt"> & { id?: string; createdAt?: string }): SummaryHistoryItem {
    const item: SummaryHistoryItem = {
      ...input,
      id: input.id ?? randomUUID(),
      createdAt: input.createdAt ?? nowIso(),
      key_points_zh: input.key_points_zh ?? [],
    };
    this.db.prepare(`INSERT INTO live_summary_items (id,session_id,created_at,provider_id,result_source,summary_zh,summary_en,key_points_zh,key_points_en,risk_level,risk_notes_zh,risk_notes_en,key_terms_json,source_transcript_start_ms,source_transcript_end_ms,source_transcript_preview) VALUES (@id,@sessionId,@createdAt,@providerId,@resultSource,@summaryZh,@summaryEn,@keyPointsZh,@keyPointsEn,@riskLevel,@riskNotesZh,@riskNotesEn,@keyTermsJson,@sourceTranscriptStartMs,@sourceTranscriptEndMs,@sourceTranscriptPreview)`).run({
      id: item.id,
      sessionId: item.sessionId,
      createdAt: item.createdAt,
      providerId: item.providerId ?? null,
      resultSource: item.resultSource ?? null,
      summaryZh: this.codec.encode(item.summary_zh),
      summaryEn: this.codec.encode(item.summary_en),
      keyPointsZh: this.codec.encode(JSON.stringify(item.key_points_zh ?? [])),
      keyPointsEn: this.codec.encode(JSON.stringify(item.key_points_en ?? [])),
      riskLevel: item.risk_level ?? null,
      riskNotesZh: this.codec.encode(item.risk_notes_zh),
      riskNotesEn: this.codec.encode(item.risk_notes_en),
      keyTermsJson: this.codec.encode(JSON.stringify(item.key_terms ?? [])),
      sourceTranscriptStartMs: item.sourceTranscriptStartMs ?? null,
      sourceTranscriptEndMs: item.sourceTranscriptEndMs ?? null,
      sourceTranscriptPreview: this.codec.encode(item.sourceTranscriptPreview),
    });
    this.updateRollingSummary(item.sessionId, item.summary_zh);
    return item;
  }
  getLiveSummaryItems(sessionId: string, limit = 200): SummaryHistoryItem[] {
    return (this.db.prepare(`SELECT * FROM live_summary_items WHERE session_id = ? ORDER BY created_at ASC LIMIT ?`).all(sessionId, limit) as any[]).map((r) => this.mapLiveSummaryItem(r));
  }
  saveSessionSummary(input: Omit<SessionSummaryRecord, "id" | "generatedAt"> & { id?: string; generatedAt?: string }): SessionSummaryRecord {
    const summary: SessionSummaryRecord = { ...input, id: input.id ?? randomUUID(), generatedAt: input.generatedAt ?? nowIso() };
    this.db.prepare(`INSERT OR REPLACE INTO session_summaries (id,session_id,session_summary_zh,session_summary_en,key_points_zh,decisions_made,unresolved_questions,risks,action_items,followup_email_en,followup_email_zh,generated_at,provider_id,result_source) VALUES (@id,@sessionId,@sessionSummaryZh,@sessionSummaryEn,@keyPointsZh,@decisionsMade,@unresolvedQuestions,@risks,@actionItems,@followupEmailEn,@followupEmailZh,@generatedAt,@providerId,@resultSource)`).run({
      id: summary.id,
      sessionId: summary.sessionId,
      sessionSummaryZh: this.codec.encode(summary.sessionSummaryZh),
      sessionSummaryEn: this.codec.encode(summary.sessionSummaryEn),
      keyPointsZh: this.codec.encode(JSON.stringify(summary.keyPointsZh)),
      decisionsMade: this.codec.encode(JSON.stringify(summary.decisionsMade)),
      unresolvedQuestions: this.codec.encode(JSON.stringify(summary.unresolvedQuestionItems ?? summary.unresolvedQuestions)),
      risks: this.codec.encode(JSON.stringify(summary.riskItems ?? summary.risks)),
      actionItems: this.codec.encode(JSON.stringify(summary.tasks ?? summary.actionItems)),
      followupEmailEn: this.codec.encode(summary.followupEmailEn),
      followupEmailZh: this.codec.encode(summary.followupEmailZh),
      generatedAt: summary.generatedAt,
      providerId: summary.providerId ?? null,
      resultSource: summary.resultSource ?? null,
    });
    this.updateRollingSummary(summary.sessionId, summary.sessionSummaryZh);
    return summary;
  }
  getSessionSummary(sessionId: string): SessionSummaryRecord | undefined {
    const row = this.db.prepare(`SELECT * FROM session_summaries WHERE session_id = ? ORDER BY generated_at DESC LIMIT 1`).get(sessionId) as any;
    return row ? this.mapSessionSummary(row) : undefined;
  }
  async backupTo(filePath: string): Promise<void> {
    mkdirSync(dirname(filePath), { recursive: true });
    await this.db.backup(filePath);
  }
  assertCanDecrypt(): void {
    const sample = this.findEncryptedSample();
    if (!sample) return;
    if (!this.encryptionSecret) {
      throw new Error("Cannot decrypt session records. ESCOPILOT_MEMORY_KEY is missing or invalid.");
    }
    try {
      const decoded = this.codec.decode(sample.value);
      if (!decoded || decoded.startsWith("v1:")) {
        throw new Error("Encrypted payload was not decoded.");
      }
    } catch {
      throw new Error("Cannot decrypt session records. ESCOPILOT_MEMORY_KEY is missing or invalid.");
    }
  }
  deleteSession(id: string): void { this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id); }
  deleteAllSessions(): void { this.db.prepare(`DELETE FROM sessions`).run(); }
  close(): void { this.db.close(); }
  private findEncryptedSample(): { tableName: string; columnName: string; value: string } | undefined {
    const columns: Array<[string, string]> = [
      ["sessions", "meeting_goal_zh"],
      ["sessions", "rolling_summary_zh"],
      ["transcript_segments", "text"],
      ["transcript_segments", "zh_translation"],
      ["memory_items", "content_zh"],
      ["memory_items", "content_en"],
      ["action_items", "action_zh"],
      ["action_items", "action_en"],
      ["session_summaries", "session_summary_zh"],
      ["session_summaries", "session_summary_en"],
      ["session_summaries", "key_points_zh"],
      ["session_summaries", "decisions_made"],
      ["session_summaries", "unresolved_questions"],
      ["session_summaries", "risks"],
      ["session_summaries", "action_items"],
      ["session_summaries", "followup_email_en"],
      ["session_summaries", "followup_email_zh"],
      ["live_summary_items", "summary_zh"],
      ["live_summary_items", "summary_en"],
      ["live_summary_items", "key_points_zh"],
      ["live_summary_items", "key_points_en"],
      ["live_summary_items", "risk_notes_zh"],
      ["live_summary_items", "risk_notes_en"],
      ["live_summary_items", "key_terms_json"],
      ["live_summary_items", "source_transcript_preview"],
    ];
    for (const [tableName, columnName] of columns) {
      try {
        const row = this.db.prepare(`SELECT ${columnName} AS value FROM ${tableName} WHERE ${columnName} LIKE 'v1:%' LIMIT 1`).get() as { value?: string } | undefined;
        if (row?.value) return { tableName, columnName, value: row.value };
      } catch {
      }
    }
    return undefined;
  }
  private mapSession(r: any): SessionRecord { return { id: r.id, title: r.title, mode: r.mode, sensitivity: r.sensitivity, asrProvider: r.asr_provider, llmProvider: r.llm_provider, cloudAllowed: Boolean(r.cloud_allowed), createdAt: r.created_at, updatedAt: r.updated_at, meetingGoalZh: this.codec.decode(r.meeting_goal_zh), rollingSummaryZh: this.codec.decode(r.rolling_summary_zh), asrCloudConfirmedAt: r.asr_cloud_confirmed_at ?? undefined, importantContext: this.codec.decode(r.important_context), status: r.session_status ?? "active", reasoningCloudConfirmedAt: r.reasoning_cloud_confirmed_at ?? undefined }; }
  private mapTranscript(r: any): TranscriptSegment { return { id: r.id, sessionId: r.session_id, speaker: r.speaker, source: r.source, language: r.language, text: this.codec.decode(r.text) ?? "", startMs: r.start_ms ?? undefined, endMs: r.end_ms ?? undefined, confidence: r.confidence ?? undefined, zhTranslation: this.codec.decode(r.zh_translation), createdAt: r.created_at }; }
  private mapMemoryItem(r: any): MemoryItem { return { id: r.id, sessionId: r.session_id, type: r.type, contentZh: this.codec.decode(r.content_zh) ?? "", contentEn: this.codec.decode(r.content_en), importance: r.importance, sensitivity: r.sensitivity, sourceSegmentId: r.source_segment_id ?? undefined, createdAt: r.created_at, expiresAt: r.expires_at ?? undefined }; }
  private mapLiveSummaryItem(r: any): SummaryHistoryItem {
    return {
      id: r.id,
      sessionId: r.session_id,
      createdAt: r.created_at,
      providerId: r.provider_id,
      resultSource: r.result_source,
      summary_zh: this.codec.decode(r.summary_zh) ?? "",
      summary_en: this.codec.decode(r.summary_en),
      key_points_zh: this.decodeJsonArray<string>(r.key_points_zh),
      key_points_en: this.decodeJsonArray<string>(r.key_points_en),
      risk_level: r.risk_level ?? undefined,
      risk_notes_zh: this.codec.decode(r.risk_notes_zh),
      risk_notes_en: this.codec.decode(r.risk_notes_en),
      key_terms: this.decodeJsonArray(r.key_terms_json),
      sourceTranscriptStartMs: r.source_transcript_start_ms ?? undefined,
      sourceTranscriptEndMs: r.source_transcript_end_ms ?? undefined,
      sourceTranscriptPreview: this.codec.decode(r.source_transcript_preview),
    };
  }
  private mapSessionSummary(r: any): SessionSummaryRecord {
    return {
      id: r.id,
      sessionId: r.session_id,
      sessionSummaryZh: this.codec.decode(r.session_summary_zh) ?? "",
      sessionSummaryEn: this.codec.decode(r.session_summary_en),
      keyPointsZh: this.decodeJsonArray(r.key_points_zh),
      decisionsMade: this.decodeJsonArray(r.decisions_made),
      decisions: this.decodeBilingualItems(r.decisions_made),
      unresolvedQuestions: this.decodeJsonArray(r.unresolved_questions).map((item) => typeof item === "string" ? item : item?.zh || item?.en || "").filter(Boolean),
      unresolvedQuestionItems: this.decodeBilingualItems(r.unresolved_questions),
      risks: this.decodeJsonArray(r.risks).map((item) => typeof item === "string" ? item : item?.zh || item?.en || "").filter(Boolean),
      riskItems: this.decodeBilingualItems(r.risks),
      actionItems: this.decodeActionItems(r.action_items),
      tasks: this.decodeTasks(r.action_items),
      followupEmailEn: this.codec.decode(r.followup_email_en),
      followupEmailZh: this.codec.decode(r.followup_email_zh),
      generatedAt: r.generated_at,
      providerId: r.provider_id ?? undefined,
      resultSource: r.result_source ?? undefined,
    };
  }
  private decodeJsonArray<T = any>(value: string | null): T[] {
    try {
      const decoded = this.codec.decode(value);
      return decoded ? JSON.parse(decoded) : [];
    } catch {
      return [];
    }
  }
  private decodeBilingualItems(value: string | null): Array<{ zh?: string; en?: string }> {
    return this.decodeJsonArray<any>(value).flatMap((item) => {
      if (typeof item === "string") return item.trim() ? [{ zh: item.trim() }] : [];
      const zh = typeof item?.zh === "string" ? item.zh : undefined;
      const en = typeof item?.en === "string" ? item.en : undefined;
      return zh || en ? [{ zh, en }] : [];
    });
  }
  private decodeTasks(value: string | null): Array<{ task_zh?: string; task_en?: string; owner?: string; due_date?: string; status?: string }> {
    return this.decodeJsonArray<any>(value).flatMap((item) => {
      const taskZh = typeof item?.task_zh === "string" ? item.task_zh : typeof item?.action_zh === "string" ? item.action_zh : undefined;
      const taskEn = typeof item?.task_en === "string" ? item.task_en : typeof item?.action_en === "string" ? item.action_en : undefined;
      if (!taskZh && !taskEn) return [];
      return [{ task_zh: taskZh, task_en: taskEn, owner: item.owner, due_date: item.due_date, status: item.status }];
    });
  }
  private decodeActionItems(value: string | null): Array<{ action_zh: string; action_en?: string; owner?: string; due_date?: string; status?: string }> {
    return this.decodeTasks(value).flatMap((item) => {
      const actionZh = item.task_zh || item.task_en || "";
      return actionZh ? [{ action_zh: actionZh, action_en: item.task_en, owner: item.owner, due_date: item.due_date, status: item.status }] : [];
    });
  }
}

function isDefaultSessionTitle(title: string, mode: ESCopilotMode): boolean {
  const escapedMode = mode === "court-safe" ? "Court Safe" : `${mode.charAt(0).toUpperCase()}${mode.slice(1)}`;
  return title === `ESCopilot ${mode} session`
    || title === `ESCopilot ${escapedMode} session`
    || title.startsWith(`${mode} meeting `)
    || /^(?:ESCopilot|E&S Copilot) (builder|lawyer|accountant|doctor|court-safe|court safe|general) session$/i.test(title);
}

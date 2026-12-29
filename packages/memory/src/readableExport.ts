import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  buildSummaryPageData,
  renderAllSessionsHtml,
  renderAllSessionsMarkdown,
  renderAllSessionsText,
  renderSessionSummariesCsv,
  renderSessionsCsv,
  renderSummaryHtml,
  renderSummaryMarkdown,
  renderSummaryText,
  renderTimelineCsv,
  renderTranscriptCsv,
  type SummaryLanguage,
  type SummaryPageData,
} from "@escopilot/shared";
import type { MemoryStore } from "./store";

export type ReadableExportFormat = "markdown" | "txt" | "html";

export interface ExportResult {
  path: string;
  fallbackUsed?: boolean;
}

export interface ReadableExportOptions {
  memory: MemoryStore;
  exportDir: string;
  language?: SummaryLanguage;
  appVersion?: string;
}

export function buildReadableSessionData(memory: MemoryStore, sessionId: string): SummaryPageData {
  memory.assertCanDecrypt();
  const session = memory.getSession(sessionId);
  if (!session) throw new Error(`Session not found: ${sessionId}`);
  return buildSummaryPageData({
    session,
    summary: memory.getSessionSummary(sessionId),
    liveSummaryTimeline: memory.getLiveSummaryItems(sessionId, 1000),
    transcript: memory.getTranscript(sessionId, 20000),
  });
}

export function buildReadableAllSessionsData(memory: MemoryStore): SummaryPageData[] {
  memory.assertCanDecrypt();
  return memory.listSessions(5000)
    .slice()
    .reverse()
    .map((session) => buildSummaryPageData({
      session,
      summary: memory.getSessionSummary(session.id),
      liveSummaryTimeline: memory.getLiveSummaryItems(session.id, 1000),
      transcript: memory.getTranscript(session.id, 20000),
    }));
}

export function exportCurrentSessionReadable(options: ReadableExportOptions & {
  sessionId: string;
  format: ReadableExportFormat;
  fallbackDir?: string;
  emergency?: boolean;
}): ExportResult {
  const data = buildReadableSessionData(options.memory, options.sessionId);
  const extension = extensionForFormat(options.format);
  const timestamp = fileTimestamp();
  const prefix = options.emergency ? "ESCopilot_export" : "ESCopilot_session";
  const fileName = `${prefix}_${safeFilePart(options.sessionId)}_${timestamp}.${extension}`;
  const footer = {
    exportedAt: new Date().toISOString(),
    appVersion: options.appVersion,
    sessionId: options.sessionId,
  };
  const content = renderByFormat(data, options.format, options.language ?? "zh", footer);
  assertReadableContent(content);
  return writeReadableFile(options.exportDir, fileName, content, options.fallbackDir);
}

export function exportAllSessionsReadable(options: ReadableExportOptions & {
  format: ReadableExportFormat;
  fallbackDir?: string;
}): ExportResult {
  const data = buildReadableAllSessionsData(options.memory);
  const extension = extensionForFormat(options.format);
  const fileName = `ESCopilot_all_sessions_${fileTimestamp()}.${extension}`;
  const footer = { exportedAt: new Date().toISOString(), appVersion: options.appVersion };
  const content = renderAllByFormat(data, options.format, options.language ?? "zh", footer);
  assertReadableContent(content);
  return writeReadableFile(options.exportDir, fileName, content, options.fallbackDir);
}

export function exportLiveTimelineCsvReadable(options: ReadableExportOptions & { sessionId: string; fallbackDir?: string }): ExportResult {
  options.memory.assertCanDecrypt();
  const session = options.memory.getSession(options.sessionId);
  if (!session) throw new Error(`Session not found: ${options.sessionId}`);
  const content = renderTimelineCsv(options.memory.getLiveSummaryItems(options.sessionId, 1000));
  assertReadableContent(content);
  return writeReadableFile(options.exportDir, `${safeFilePart(options.sessionId)}_live_summary_timeline_${fileTimestamp()}.csv`, content, options.fallbackDir);
}

export function exportDecodedCsvSet(options: ReadableExportOptions & { outputDir: string }): string {
  const data = buildReadableAllSessionsData(options.memory);
  const sessions = data.map((item) => item.session);
  const transcript = data.flatMap((item) => item.transcript);
  const summaries = data.flatMap((item) => item.summary ? [item.summary] : []);
  const timeline = data.flatMap((item) => item.liveSummaryTimeline);
  mkdirSync(options.outputDir, { recursive: true });
  const files: Array<[string, string]> = [
    ["sessions_decoded.csv", renderSessionsCsv(sessions)],
    ["transcript_segments_decoded.csv", renderTranscriptCsv(transcript)],
    ["live_summary_items_decoded.csv", renderTimelineCsv(timeline)],
    ["session_summaries_decoded.csv", renderSessionSummariesCsv(summaries)],
  ];
  for (const [name, content] of files) {
    assertReadableContent(content);
    writeFileSync(path.join(options.outputDir, name), content, "utf8");
  }
  return options.outputDir;
}

function renderByFormat(data: SummaryPageData, format: ReadableExportFormat, language: SummaryLanguage, footer: { exportedAt: string; appVersion?: string; sessionId?: string }): string {
  if (format === "html") return renderSummaryHtml(data, language, footer);
  if (format === "txt") return renderSummaryText(data, language, footer);
  return renderSummaryMarkdown(data, language, footer);
}

function renderAllByFormat(data: SummaryPageData[], format: ReadableExportFormat, language: SummaryLanguage, footer: { exportedAt: string; appVersion?: string }): string {
  if (format === "html") return renderAllSessionsHtml(data, language, footer);
  if (format === "txt") return renderAllSessionsText(data, language, footer);
  return renderAllSessionsMarkdown(data, language, footer);
}

function writeReadableFile(exportDir: string, fileName: string, content: string, fallbackDir?: string): ExportResult {
  try {
    mkdirSync(exportDir, { recursive: true });
    const filePath = path.join(exportDir, fileName);
    writeFileSync(filePath, content, "utf8");
    return { path: filePath };
  } catch (primaryError) {
    if (!fallbackDir) throw primaryError;
    mkdirSync(fallbackDir, { recursive: true });
    const fallbackPath = path.join(fallbackDir, fileName);
    writeFileSync(fallbackPath, content, "utf8");
    return { path: fallbackPath, fallbackUsed: true };
  }
}

function assertReadableContent(content: string): void {
  if (/\bv1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+/.test(content)) {
    throw new Error("Cannot decrypt session records. ESCOPILOT_MEMORY_KEY is missing or invalid.");
  }
}

function extensionForFormat(format: ReadableExportFormat): string {
  if (format === "markdown") return "md";
  return format;
}

function safeFilePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "session";
}

function fileTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

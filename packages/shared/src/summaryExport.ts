import type { SessionRecord, SessionSummaryRecord, SummaryHistoryItem, TranscriptSegment } from "./types";

export type SummaryLanguage = "zh" | "en";

export interface SummaryPageData {
  session: SessionRecord;
  summary?: SessionSummaryRecord;
  liveSummaryTimeline: SummaryHistoryItem[];
  transcript: TranscriptSegment[];
}

export interface ExportFooter {
  exportedAt?: string;
  appVersion?: string;
  sessionId?: string;
  exportPath?: string;
}

export function buildSummaryPageData(input: {
  session: SessionRecord;
  summary?: SessionSummaryRecord;
  liveSummaryTimeline?: SummaryHistoryItem[];
  transcript?: TranscriptSegment[];
}): SummaryPageData {
  return {
    session: input.session,
    summary: input.summary,
    liveSummaryTimeline: [...(input.liveSummaryTimeline ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    transcript: input.transcript ?? [],
  };
}

export function renderSummaryMarkdown(data: SummaryPageData, language: SummaryLanguage = "zh", footer?: ExportFooter): string {
  const summary = data.summary;
  return compactLines([
    "# ESCopilot Session Export",
    "",
    `## Session: ${data.session.title || data.session.mode}`,
    "",
    "### Session Summary",
    selectSummaryText(summary, language) || emptySummaryText(language),
    "",
    "### Decisions / 明确决议",
    renderPlainList(selectBilingualList(summary?.decisions, summary?.decisionsMade, language)),
    "",
    "### Tasks / 待办任务",
    renderPlainList(selectTaskList(summary?.tasks, summary?.actionItems, language)),
    "",
    "### Live Summary Timeline / 实时大意时间线",
    renderTimelineMarkdown(data.liveSummaryTimeline, language),
    "",
    "### Risks / Open Questions",
    renderPlainList([
      ...selectBilingualList(summary?.riskItems, summary?.risks, language),
      ...selectBilingualList(summary?.unresolvedQuestionItems, summary?.unresolvedQuestions, language),
    ]),
    "",
    "### Full Transcript / 完整转写",
    renderTranscriptMarkdown(data.transcript, language),
    "",
    renderDiagnosticsFooter(footer),
  ]);
}

export function renderSummaryText(data: SummaryPageData, language: SummaryLanguage = "zh", footer?: ExportFooter): string {
  const summary = data.summary;
  return compactLines([
    "ESCOPILOT SESSION EXPORT",
    "",
    `SESSION: ${data.session.title || data.session.mode}`,
    "",
    "SESSION SUMMARY",
    selectSummaryText(summary, language) || emptySummaryText(language),
    "",
    "DECISIONS / 明确决议",
    renderPlainList(selectBilingualList(summary?.decisions, summary?.decisionsMade, language)),
    "",
    "TASKS / 待办任务",
    renderPlainList(selectTaskList(summary?.tasks, summary?.actionItems, language)),
    "",
    "LIVE SUMMARY TIMELINE / 实时大意时间线",
    renderTimelineText(data.liveSummaryTimeline, language),
    "",
    "RISKS / OPEN QUESTIONS",
    renderPlainList([
      ...selectBilingualList(summary?.riskItems, summary?.risks, language),
      ...selectBilingualList(summary?.unresolvedQuestionItems, summary?.unresolvedQuestions, language),
    ]),
    "",
    "FULL TRANSCRIPT / 完整转写",
    renderTranscriptText(data.transcript, language),
    "",
    renderDiagnosticsFooter(footer, true),
  ]);
}

export function renderSummaryHtml(data: SummaryPageData, language: SummaryLanguage = "zh", footer?: ExportFooter): string {
  const markdownLike = renderSummaryText(data, language, footer);
  const sections = markdownLike.split(/\n\n+/).map((block) => {
    const [first, ...rest] = block.split("\n");
    const heading = first ?? "";
    if (/^[A-Z /]+$/.test(heading) || heading.includes(" / ")) {
      return `<section class="card"><h2>${escapeHtml(heading)}</h2><pre>${escapeHtml(rest.join("\n"))}</pre></section>`;
    }
    return `<section class="card"><pre>${escapeHtml(block)}</pre></section>`;
  }).join("\n");
  return `<!doctype html>
<html lang="${language === "zh" ? "zh" : "en"}">
<head>
  <meta charset="utf-8">
  <title>ESCopilot Session Export</title>
  <style>
    body { margin: 0; padding: 32px; font-family: "Segoe UI", Arial, sans-serif; background: #f8fafc; color: #111827; }
    main { max-width: 1080px; margin: 0 auto; }
    h1 { margin: 0 0 20px; font-size: 28px; }
    h2 { margin: 0 0 10px; font-size: 17px; color: #0f172a; }
    .card { background: #fff; border: 1px solid #d7dee8; border-radius: 12px; padding: 18px; margin: 14px 0; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05); }
    pre { white-space: pre-wrap; margin: 0; line-height: 1.55; font: 14px/1.55 "Segoe UI", Arial, sans-serif; }
  </style>
</head>
<body>
  <main>
    <h1>ESCopilot Session Export</h1>
    ${sections}
  </main>
</body>
</html>`;
}

export function renderAllSessionsMarkdown(items: SummaryPageData[], language: SummaryLanguage = "zh", footer?: ExportFooter): string {
  return compactLines([
    "# ESCopilot All Sessions Export",
    "",
    ...items.flatMap((item, index) => [
      `# Session ${index + 1}: ${item.session.title || item.session.mode}`,
      "",
      renderSummaryMarkdown(item, language),
      "",
    ]),
    renderDiagnosticsFooter(footer),
  ]);
}

export function renderAllSessionsText(items: SummaryPageData[], language: SummaryLanguage = "zh", footer?: ExportFooter): string {
  return compactLines([
    "ESCOPILOT ALL SESSIONS EXPORT",
    "",
    ...items.flatMap((item, index) => [
      `SESSION ${index + 1}: ${item.session.title || item.session.mode}`,
      "",
      renderSummaryText(item, language),
      "",
    ]),
    renderDiagnosticsFooter(footer, true),
  ]);
}

export function renderAllSessionsHtml(items: SummaryPageData[], language: SummaryLanguage = "zh", footer?: ExportFooter): string {
  return `<!doctype html>
<html lang="${language === "zh" ? "zh" : "en"}">
<head>
  <meta charset="utf-8">
  <title>ESCopilot All Sessions Export</title>
  <style>
    body { margin: 0; padding: 32px; font-family: "Segoe UI", Arial, sans-serif; background: #f8fafc; color: #111827; }
    main { max-width: 1120px; margin: 0 auto; }
    h1 { font-size: 28px; }
    .session { margin: 24px 0 40px; }
    iframe { width: 100%; border: 0; min-height: 600px; }
    .card { background: #fff; border: 1px solid #d7dee8; border-radius: 12px; padding: 18px; margin: 14px 0; }
    pre { white-space: pre-wrap; margin: 0; line-height: 1.55; font: 14px/1.55 "Segoe UI", Arial, sans-serif; }
  </style>
</head>
<body>
  <main>
    <h1>ESCopilot All Sessions Export</h1>
    ${items.map((item, index) => `<section class="session"><h2>Session ${index + 1}: ${escapeHtml(item.session.title || item.session.mode)}</h2>${renderSummaryHtml(item, language).replace(/^<!doctype html>[\s\S]*?<main>\s*<h1>ESCopilot Session Export<\/h1>/, "").replace(/<\/main>[\s\S]*$/, "")}</section>`).join("\n")}
    <section class="card"><pre>${escapeHtml(renderDiagnosticsFooter(footer, true))}</pre></section>
  </main>
</body>
</html>`;
}

export function renderTimelineCsv(items: SummaryHistoryItem[]): string {
  const rows = [
    ["session_id", "time_start", "time_end", "created_at", "summary_zh", "summary_en", "key_points", "risk_level", "risk_notes", "key_terms"],
    ...items.map((item) => [
      item.sessionId,
      item.sourceTranscriptStartMs?.toString() ?? "",
      item.sourceTranscriptEndMs?.toString() ?? "",
      item.createdAt,
      item.summary_zh,
      item.summary_en ?? "",
      JSON.stringify({ zh: item.key_points_zh ?? [], en: item.key_points_en ?? [] }),
      item.risk_level ?? "",
      item.risk_notes_zh ?? item.risk_notes_en ?? "",
      JSON.stringify(item.key_terms ?? []),
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

export function renderTranscriptCsv(segments: TranscriptSegment[]): string {
  const rows = [
    ["session_id", "speaker", "source", "language", "text", "zh_translation", "start_ms", "end_ms", "created_at"],
    ...segments.map((segment) => [
      segment.sessionId,
      speakerName(segment.speaker),
      segment.source,
      segment.language,
      segment.text,
      segment.zhTranslation ?? "",
      segment.startMs?.toString() ?? "",
      segment.endMs?.toString() ?? "",
      segment.createdAt,
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

export function renderSessionSummariesCsv(items: SessionSummaryRecord[]): string {
  const rows = [
    ["session_id", "session_summary_zh", "session_summary_en", "decisions", "tasks", "risks", "generated_at"],
    ...items.map((summary) => [
      summary.sessionId,
      summary.sessionSummaryZh,
      summary.sessionSummaryEn ?? "",
      JSON.stringify(summary.decisions ?? summary.decisionsMade ?? []),
      JSON.stringify(summary.tasks ?? summary.actionItems ?? []),
      JSON.stringify(summary.riskItems ?? summary.risks ?? []),
      summary.generatedAt,
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

export function renderSessionsCsv(items: SessionRecord[]): string {
  const rows = [
    ["session_id", "title", "mode", "created_at", "updated_at"],
    ...items.map((session) => [session.id, session.title, session.mode, session.createdAt, session.updatedAt]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

export function selectLiveSummaryText(item: SummaryHistoryItem, language: SummaryLanguage): { text: string; fallback: boolean } {
  if (language === "en") {
    const text = item.summary_en?.trim() || item.summary_zh.trim();
    return { text, fallback: !item.summary_en?.trim() && Boolean(item.summary_zh.trim()) };
  }
  const text = item.summary_zh.trim() || item.summary_en?.trim() || "";
  return { text, fallback: !item.summary_zh.trim() && Boolean(item.summary_en?.trim()) };
}

export function selectLiveKeyPoints(item: SummaryHistoryItem, language: SummaryLanguage): string[] {
  if (language === "en" && item.key_points_en?.length) return item.key_points_en;
  return item.key_points_zh?.length ? item.key_points_zh : item.key_points_en ?? [];
}

export function selectLiveRiskNotes(item: SummaryHistoryItem, language: SummaryLanguage): string {
  if (language === "en") return item.risk_notes_en?.trim() || item.risk_notes_zh?.trim() || "";
  return item.risk_notes_zh?.trim() || item.risk_notes_en?.trim() || "";
}

export function formatTimelineRange(item: SummaryHistoryItem): string {
  if (typeof item.sourceTranscriptStartMs === "number" && typeof item.sourceTranscriptEndMs === "number") {
    return `${formatDuration(item.sourceTranscriptStartMs)}-${formatDuration(item.sourceTranscriptEndMs)}`;
  }
  const date = new Date(item.createdAt);
  return Number.isNaN(date.getTime()) ? item.createdAt : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function renderTimelineMarkdown(items: SummaryHistoryItem[], language: SummaryLanguage): string {
  if (!items.length) return language === "zh" ? "暂无实时大意记录。" : "No live summary timeline yet.";
  return items.map((item, index) => {
    const points = selectLiveKeyPoints(item, language);
    const riskNotes = selectLiveRiskNotes(item, language);
    const terms = item.key_terms ?? [];
    return [
      `${index + 1}. [${formatTimelineRange(item)}] ${selectLiveSummaryText(item, language).text}`,
      points.length ? ["   Key points:", ...points.slice(0, 5).map((point) => `   - ${point}`)].join("\n") : "",
      `   Risk: ${item.risk_level ?? "none"}${riskNotes ? ` - ${riskNotes}` : ""}`,
      terms.length ? ["   Key terms:", ...terms.slice(0, 8).map((term) => `   - ${term.term}${termExplanation(term, language) ? `: ${termExplanation(term, language)}` : ""}`)].join("\n") : "",
    ].filter(Boolean).join("\n");
  }).join("\n\n");
}

function renderTimelineText(items: SummaryHistoryItem[], language: SummaryLanguage): string {
  if (!items.length) return language === "zh" ? "暂无实时大意记录。" : "No live summary timeline yet.";
  return items.map((item, index) => {
    const points = selectLiveKeyPoints(item, language);
    const riskNotes = selectLiveRiskNotes(item, language);
    const terms = item.key_terms?.map((term) => {
      const explanation = termExplanation(term, language);
      return explanation ? `${term.term}: ${explanation}` : term.term;
    }) ?? [];
    return [
      `${index + 1}. [${formatTimelineRange(item)}]`,
      `Summary: ${selectLiveSummaryText(item, language).text}`,
      points.length ? `Key points:\n${points.slice(0, 5).map((point) => `- ${point}`).join("\n")}` : "",
      `Risk: ${item.risk_level ?? "none"}${riskNotes ? ` - ${riskNotes}` : ""}`,
      terms.length ? `Key terms: ${terms.join("; ")}` : "",
    ].filter(Boolean).join("\n");
  }).join("\n\n");
}

function renderTranscriptMarkdown(transcript: TranscriptSegment[], language: SummaryLanguage): string {
  if (!transcript.length) return "No transcript recorded.";
  return transcript.map((segment, index) => {
    const primary = language === "zh" && segment.zhTranslation ? segment.zhTranslation : segment.text;
    const secondary = language === "zh" && segment.zhTranslation && segment.zhTranslation !== segment.text
      ? `\n   Original: ${segment.text}`
      : segment.zhTranslation && segment.zhTranslation !== segment.text
        ? `\n   中文: ${segment.zhTranslation}`
        : "";
    return `${index + 1}. ${speakerName(segment.speaker)}: ${primary}${secondary}`;
  }).join("\n\n");
}

function renderTranscriptText(transcript: TranscriptSegment[], language: SummaryLanguage): string {
  if (!transcript.length) return "No transcript recorded.";
  return transcript.map((segment, index) => {
    const primary = language === "zh" && segment.zhTranslation ? segment.zhTranslation : segment.text;
    const secondary = language === "zh" && segment.zhTranslation && segment.zhTranslation !== segment.text
      ? `\n   Original: ${segment.text}`
      : segment.zhTranslation && segment.zhTranslation !== segment.text
        ? `\n   中文: ${segment.zhTranslation}`
        : "";
    return `${index + 1}. ${speakerName(segment.speaker)}: ${primary}${secondary}`;
  }).join("\n\n");
}

function selectSummaryText(summary: SessionSummaryRecord | undefined, language: SummaryLanguage): string {
  if (!summary) return "";
  if (language === "en") return summary.sessionSummaryEn?.trim() || summary.sessionSummaryZh.trim();
  return summary.sessionSummaryZh.trim() || summary.sessionSummaryEn?.trim() || "";
}

function selectBilingualList(items: Array<{ zh?: string; en?: string }> | undefined, fallback: string[] | undefined, language: SummaryLanguage): string[] {
  if (items?.length) return items.map((item) => language === "en" ? item.en || item.zh || "" : item.zh || item.en || "").filter(Boolean);
  return fallback ?? [];
}

function selectTaskList(
  tasks: Array<{ task_zh?: string; task_en?: string; owner?: string; due_date?: string; status?: string }> | undefined,
  fallback: Array<{ action_zh: string; action_en?: string; owner?: string; due_date?: string; status?: string }> | undefined,
  language: SummaryLanguage,
): string[] {
  const items = tasks?.length
    ? tasks.map((item) => ({ text: language === "en" ? item.task_en || item.task_zh || "" : item.task_zh || item.task_en || "", owner: item.owner, due: item.due_date, status: item.status }))
    : (fallback ?? []).map((item) => ({ text: language === "en" ? item.action_en || item.action_zh : item.action_zh || item.action_en || "", owner: item.owner, due: item.due_date, status: item.status }));
  return items.filter((item) => item.text).map((item) => `${item.text}${item.owner ? ` (Owner: ${item.owner})` : ""}${item.due ? ` (Due: ${item.due})` : ""}${item.status ? ` [${item.status}]` : ""}`);
}

function renderPlainList(items: string[]): string {
  return items.length ? items.map((item) => `- ${item}`).join("\n") : "- None recorded";
}

function renderDiagnosticsFooter(footer: ExportFooter | undefined, textMode = false): string {
  if (!footer) return "";
  const lines = [
    textMode ? "DIAGNOSTICS" : "### Diagnostics",
    `exported_at: ${footer.exportedAt ?? new Date().toISOString()}`,
    footer.appVersion ? `app_version: ${footer.appVersion}` : "",
    footer.sessionId ? `session_id: ${footer.sessionId}` : "",
    footer.exportPath ? `export_path: ${footer.exportPath}` : "",
  ].filter(Boolean);
  return lines.join("\n");
}

function termExplanation(term: { explanation_zh?: string; explanation_en?: string }, language: SummaryLanguage): string {
  if (language === "en") return term.explanation_en ?? term.explanation_zh ?? "";
  return term.explanation_zh ?? term.explanation_en ?? "";
}

function speakerName(value: string): string {
  if (value === "user") return "我方";
  if (value === "remote") return "对方";
  if (value === "system") return "系统";
  return "未知";
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function emptySummaryText(language: SummaryLanguage): string {
  return language === "zh" ? "暂无会议总结。" : "No session summary yet.";
}

function compactLines(lines: string[]): string {
  return lines.filter((line) => line !== undefined).join("\n").replace(/\n{4,}/g, "\n\n\n").trimEnd() + "\n";
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function csvCell(value: string): string {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

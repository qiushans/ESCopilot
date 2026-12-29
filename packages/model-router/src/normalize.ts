import { modelTaskResponseSchema, type ModelTaskResponse, type ReplyOption } from "@escopilot/shared";
import { normalizeKeyTermsForDisplay } from "./keyTerms";

type Tone = NonNullable<ReplyOption["tone"]>;
type RiskLevel = ModelTaskResponse["risk_level"];

const VALID_TONES: Tone[] = ["clarify", "conservative", "neutral", "firm", "progress"];
const VALID_RISK_LEVELS: RiskLevel[] = ["none", "low", "medium", "high"];

const TONE_ALIASES: Record<string, Tone> = {
  concern: "clarify",
  question: "clarify",
  ask: "clarify",
  cautious: "conservative",
  careful: "conservative",
  assertive: "firm",
  direct: "firm",
  action: "progress",
  next_step: "progress",
  "next-step": "progress",
  nextstep: "progress",
};

export interface ParsedModelTaskResponse {
  response: ModelTaskResponse;
  partial: boolean;
  parserError?: string;
}

export function normalizeTone(value: unknown): Tone {
  const normalized = stringValue(value).toLowerCase().replace(/\s+/g, "_");
  if ((VALID_TONES as string[]).includes(normalized)) return normalized as Tone;
  return TONE_ALIASES[normalized] ?? "neutral";
}

export function normalizeRiskLevel(value: unknown): RiskLevel {
  const normalized = stringValue(value).toLowerCase();
  return (VALID_RISK_LEVELS as string[]).includes(normalized) ? normalized as RiskLevel : "none";
}

export function normalizeModelTaskCandidate(input: unknown): Record<string, unknown> {
  const source = asRecord(input);
  const summaryZh = stringValue(source.summary_zh || source.session_summary_zh);
  const summaryEn = optionalString(source.summary_en || source.session_summary_en);
  const sessionSummaryZh = stringValue(source.session_summary_zh || source.summary_zh);
  const sessionSummaryEn = optionalString(source.session_summary_en || source.summary_en);

  return {
    summary_zh: summaryZh,
    summary_en: summaryEn,
    session_summary_zh: sessionSummaryZh || undefined,
    session_summary_en: sessionSummaryEn,
    key_terms: normalizeKeyTerms(source.key_terms),
    risk_level: normalizeRiskLevel(source.risk_level),
    risk_notes_zh: stringValue(source.risk_notes_zh),
    reply_options: normalizeReplyOptions(source.reply_options),
    key_points_zh: arrayOfStrings(source.key_points_zh),
    decisions: normalizeBilingualItems(source.decisions),
    tasks: normalizeTasks(source.tasks),
    decisions_made: arrayOfStrings(source.decisions_made),
    unresolved_questions: normalizeBilingualItems(source.unresolved_questions),
    risks: normalizeBilingualItems(source.risks),
    action_items: normalizeActionItems(source.action_items),
    followup_email_en: stringValue(source.followup_email_en),
    followup_email_zh: stringValue(source.followup_email_zh),
    translations: normalizeTranslations(source.translations),
  };
}

export function parseNormalizedModelTaskResponse(input: unknown): ParsedModelTaskResponse {
  const normalized = normalizeModelTaskCandidate(input);
  const parsed = modelTaskResponseSchema.safeParse(normalized);
  if (parsed.success) return { response: fillCompatibilityAliases(parsed.data), partial: false };

  const salvaged = salvageModelTaskResponse(normalized);
  if (hasUsefulModelContent(salvaged)) {
    return {
      response: salvaged,
      partial: true,
      parserError: `Model JSON was salvaged after schema validation failed: ${parsed.error.message}`,
    };
  }

  throw new Error(`Model JSON did not match schema after normalization: ${parsed.error.message}`);
}

export function salvageModelTaskResponse(input: unknown): ModelTaskResponse {
  const normalized = normalizeModelTaskCandidate(input);
  const response: ModelTaskResponse = {
    summary_zh: stringValue(normalized.summary_zh || normalized.session_summary_zh),
    summary_en: optionalString(normalized.summary_en || normalized.session_summary_en),
    session_summary_zh: optionalString(normalized.session_summary_zh || normalized.summary_zh),
    session_summary_en: optionalString(normalized.session_summary_en || normalized.summary_en),
    key_terms: normalizeKeyTerms(normalized.key_terms),
    risk_level: normalizeRiskLevel(normalized.risk_level),
    risk_notes_zh: stringValue(normalized.risk_notes_zh),
    reply_options: normalizeReplyOptions(normalized.reply_options),
    key_points_zh: arrayOfStrings(normalized.key_points_zh),
    decisions: normalizeBilingualItems(normalized.decisions),
    tasks: normalizeTasks(normalized.tasks),
    decisions_made: arrayOfStrings(normalized.decisions_made),
    unresolved_questions: normalizeBilingualItems(normalized.unresolved_questions),
    risks: normalizeBilingualItems(normalized.risks),
    action_items: normalizeActionItems(normalized.action_items),
    followup_email_en: stringValue(normalized.followup_email_en),
    followup_email_zh: stringValue(normalized.followup_email_zh),
    translations: normalizeTranslations(normalized.translations),
  };
  return fillCompatibilityAliases(response);
}

export function hasUsefulModelContent(response: ModelTaskResponse): boolean {
  return Boolean(
    response.summary_zh.trim()
    || response.session_summary_zh?.trim()
    || response.risk_notes_zh.trim()
    || response.key_terms.length
    || response.reply_options.length
    || response.key_points_zh?.length
    || response.decisions?.length
    || response.tasks?.length
    || response.decisions_made?.length
    || response.unresolved_questions?.length
    || response.risks?.length
    || response.action_items?.length
    || response.followup_email_en?.trim()
    || response.followup_email_zh?.trim()
    || response.translations?.length,
  );
}

function normalizeReplyOptions(value: unknown): ModelTaskResponse["reply_options"] {
  if (!Array.isArray(value)) return [];
  const options: ModelTaskResponse["reply_options"] = [];
  for (const item of value) {
    const source = asRecord(item);
    const english = stringValue(source.english || source.text || source.reply);
    if (!english) continue;
    const label = stringValue(source.label_zh || source.label || source.title) || "回复";
    options.push({
      label_zh: label,
      english,
      tone: normalizeTone(source.tone),
    });
  }
  return options.slice(0, 6);
}

const normalizeKeyTerms = normalizeKeyTermsForDisplay;

function normalizeActionItems(value: unknown): NonNullable<ModelTaskResponse["action_items"]> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const source = asRecord(item);
    const actionZh = stringValue(source.action_zh || source.action || source.task_zh || source.task);
    if (!actionZh) return [];
    return [{
      action_zh: actionZh,
      action_en: optionalString(source.action_en || source.task_en),
      owner: optionalString(source.owner),
      due_date: optionalString(source.due_date || source.dueDate),
      status: optionalString(source.status),
    }];
  });
}

function normalizeTasks(value: unknown): NonNullable<ModelTaskResponse["tasks"]> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const source = asRecord(item);
    const taskZh = stringValue(source.task_zh || source.action_zh || source.task || source.action);
    const taskEn = optionalString(source.task_en || source.action_en);
    if (!taskZh && !taskEn) return [];
    return [{
      task_zh: taskZh || undefined,
      task_en: taskEn,
      owner: optionalString(source.owner),
      due_date: optionalString(source.due_date || source.dueDate),
      status: optionalString(source.status),
    }];
  });
}

function normalizeBilingualItems(value: unknown): NonNullable<ModelTaskResponse["decisions"]> {
  if (!Array.isArray(value)) return [];
  const normalized: NonNullable<ModelTaskResponse["decisions"]> = [];
  for (const item of value) {
    if (typeof item === "string") {
      const text = item.trim();
      if (text) normalized.push({ zh: text });
      continue;
    }
    const source = asRecord(item);
    const zh = optionalString(source.zh || source.text_zh || source.decision_zh || source.question_zh || source.risk_zh);
    const en = optionalString(source.en || source.text_en || source.decision_en || source.question_en || source.risk_en);
    if (zh || en) normalized.push({ zh, en });
  }
  return normalized;
}

function normalizeTranslations(value: unknown): NonNullable<ModelTaskResponse["translations"]> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const source = asRecord(item);
    const segmentId = stringValue(source.segment_id || source.segmentId || source.id);
    const zh = normalizeZhTranslation(stringValue(source.zh || source.translation_zh || source.translation));
    if (!segmentId || !zh) return [];
    return [{ segment_id: segmentId, zh }];
  });
}

export function normalizeZhTranslation(value: string): string {
  return value
    .trim()
    .replace(/^(远程|对方|我方|用户|REMOTE|YOU|USER|Speaker|Remote speaker|Unknown)\s*[:：]\s*/i, "")
    .trim();
}

function arrayOfStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => stringValue(item)).filter(Boolean);
}

function fillCompatibilityAliases(response: ModelTaskResponse): ModelTaskResponse {
  return {
    ...response,
    summary_zh: response.summary_zh || response.session_summary_zh || "",
    summary_en: response.summary_en || response.session_summary_en,
    session_summary_zh: response.session_summary_zh || response.summary_zh || undefined,
    session_summary_en: response.session_summary_en || response.summary_en,
    followup_email_en: response.followup_email_en ?? "",
    followup_email_zh: response.followup_email_zh ?? "",
    key_terms: response.key_terms ?? [],
    reply_options: (response.reply_options ?? []).slice(0, 6),
    risk_level: normalizeRiskLevel(response.risk_level),
    risk_notes_zh: response.risk_notes_zh ?? "",
    action_items: response.action_items ?? [],
    tasks: response.tasks ?? [],
    decisions: response.decisions ?? [],
    unresolved_questions: response.unresolved_questions ?? [],
    risks: response.risks ?? [],
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value === undefined || value === null) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value).trim();
  return "";
}

function optionalString(value: unknown): string | undefined {
  const text = stringValue(value);
  return text || undefined;
}

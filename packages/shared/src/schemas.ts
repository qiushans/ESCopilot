import { z } from "zod/v3";
import type { ModelTaskResponse } from "./types";

const actionItemSchema = z.object({
  action_zh: z.string(),
  action_en: z.string().optional(),
  owner: z.string().optional(),
  due_date: z.string().optional(),
  status: z.string().optional(),
});

const bilingualItemSchema = z.object({
  zh: z.string().optional(),
  en: z.string().optional(),
});

const taskItemSchema = z.object({
  task_zh: z.string().optional(),
  task_en: z.string().optional(),
  owner: z.string().optional(),
  due_date: z.string().optional(),
  status: z.string().optional(),
});

export const meetingSummaryResultSchema = z.object({
  session_summary_zh: z.string().default(""),
  session_summary_en: z.string().optional(),
  key_points_zh: z.array(z.string()).default([]),
  decisions: z.array(bilingualItemSchema).default([]),
  tasks: z.array(taskItemSchema).default([]),
  risks: z.array(bilingualItemSchema).default([]),
  unresolved_questions: z.array(bilingualItemSchema).default([]),
  decisions_made: z.array(z.string()).default([]),
  action_items: z.array(actionItemSchema).default([]),
  followup_email_en: z.string().default(""),
  followup_email_zh: z.string().default(""),
});

export type MeetingSummaryResult = z.infer<typeof meetingSummaryResultSchema>;

export const modelTaskResponseSchema = z.object({
  summary_zh: z.string().default(""),
  summary_en: z.string().optional(),
  session_summary_zh: z.string().optional(),
  session_summary_en: z.string().optional(),
  key_terms: z.array(z.object({
    term: z.string(),
    explanation_zh: z.string(),
    suggested_question_en: z.string().optional(),
    category: z.string().optional(),
  })).default([]),
  risk_level: z.enum(["none", "low", "medium", "high"]).default("none"),
  risk_notes_zh: z.string().default(""),
  reply_options: z.array(z.object({
    label_zh: z.string(),
    english: z.string(),
    tone: z.enum(["clarify", "conservative", "neutral", "firm", "progress"]).optional(),
  })).max(6).default([]),
  key_points_zh: z.array(z.string()).optional(),
  decisions: z.array(bilingualItemSchema).optional(),
  tasks: z.array(taskItemSchema).optional(),
  decisions_made: z.array(z.string()).optional(),
  unresolved_questions: z.array(z.union([z.string(), bilingualItemSchema])).optional(),
  risks: z.array(z.union([z.string(), bilingualItemSchema])).optional(),
  action_items: z.array(actionItemSchema).optional(),
  followup_email_en: z.string().optional(),
  followup_email_zh: z.string().optional(),
  translations: z.array(z.object({
    segment_id: z.string(),
    zh: z.string(),
  })).optional(),
});

export function normalizeMeetingSummaryResponse(response: ModelTaskResponse): MeetingSummaryResult {
  const decisions = normalizeBilingualItems(response.decisions, response.decisions_made);
  const tasks = normalizeTasks(response.tasks, response.action_items);
  const risks = normalizeBilingualItems(response.risks, response.risk_notes_zh ? [response.risk_notes_zh] : []);
  const unresolved = normalizeBilingualItems(response.unresolved_questions);
  return meetingSummaryResultSchema.parse({
    session_summary_zh: response.session_summary_zh || response.summary_zh || "",
    session_summary_en: response.session_summary_en || response.summary_en,
    key_points_zh: response.key_points_zh ?? [],
    decisions,
    tasks,
    risks,
    unresolved_questions: unresolved,
    decisions_made: decisions.map((item) => item.zh || item.en || "").filter(Boolean),
    action_items: tasks.map((item) => ({
      action_zh: item.task_zh || item.task_en || "",
      action_en: item.task_en,
      owner: item.owner,
      due_date: item.due_date,
      status: item.status,
    })).filter((item) => item.action_zh),
    followup_email_en: response.followup_email_en ?? "",
    followup_email_zh: response.followup_email_zh ?? "",
  });
}

export function meetingSummaryHasContent(summary: MeetingSummaryResult): boolean {
  return Boolean(
    summary.session_summary_zh.trim()
    || summary.session_summary_en?.trim()
    || summary.key_points_zh.length
    || summary.decisions.length
    || summary.tasks.length
    || summary.decisions_made.length
    || summary.unresolved_questions.length
    || summary.risks.length
    || summary.action_items.length
  );
}

export function normalizeBilingualItems(
  preferred?: Array<string | { zh?: string; en?: string }>,
  fallback?: string[],
): Array<{ zh?: string; en?: string }> {
  const items = preferred?.length ? preferred : fallback;
  if (!items?.length) return [];
  const normalized: Array<{ zh?: string; en?: string }> = [];
  for (const item of items) {
    if (typeof item === "string") {
      const text = item.trim();
      if (text) normalized.push({ zh: text });
      continue;
    }
    const zh = item.zh?.trim();
    const en = item.en?.trim();
    if (zh || en) normalized.push({ zh, en });
  }
  return normalized;
}

export function normalizeTasks(
  preferred?: Array<{ task_zh?: string; task_en?: string; owner?: string; due_date?: string; status?: string }>,
  fallback?: Array<{ action_zh: string; action_en?: string; owner?: string; due_date?: string; status?: string }>,
): Array<{ task_zh?: string; task_en?: string; owner?: string; due_date?: string; status?: string }> {
  const tasks = preferred?.length ? preferred : fallback?.map((item) => ({
    task_zh: item.action_zh,
    task_en: item.action_en,
    owner: item.owner,
    due_date: item.due_date,
    status: item.status,
  }));
  return (tasks ?? []).flatMap((item) => {
    const taskZh = item.task_zh?.trim();
    const taskEn = item.task_en?.trim();
    if (!taskZh && !taskEn) return [];
    return [{
      task_zh: taskZh,
      task_en: taskEn,
      owner: item.owner?.trim(),
      due_date: item.due_date?.trim(),
      status: item.status?.trim(),
    }];
  });
}

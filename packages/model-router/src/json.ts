import type { ModelTaskResponse } from "@escopilot/shared";
import { parseNormalizedModelTaskResponse, type ParsedModelTaskResponse } from "./normalize";

export function extractJson(text: string): string {
  const cleaned = stripMarkdownCodeFences(stripThinkBlocks(text)).trim();
  const start = cleaned.indexOf("{");
  if (start < 0) return cleaned;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < cleaned.length; index += 1) {
    const char = cleaned[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === "\"") {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return cleaned.slice(start, index + 1);
    }
  }
  return cleaned;
}

export function parseModelTaskResponse(text: string): ModelTaskResponse {
  return parseModelTaskResponseDetailed(text).response;
}

export function parseModelTaskResponseDetailed(text: string): ParsedModelTaskResponse {
  const parsed = JSON.parse(extractJson(text));
  return parseNormalizedModelTaskResponse(parsed);
}

function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "");
}

function stripMarkdownCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced?.[1] ?? trimmed;
}

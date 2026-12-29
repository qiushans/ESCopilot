import type { KeyTermExplanation, TranscriptSegment } from "@escopilot/shared";

const CATEGORY_WORDS: Array<{ category: NonNullable<KeyTermExplanation["category"]>; pattern: RegExp }> = [
  { category: "legal", pattern: /\b(contract|liability|settlement|court|legal|agreement|clause)\b/i },
  { category: "medical", pattern: /\b(diagnosis|medication|treatment|symptom|doctor|dose|referral)\b/i },
  { category: "accounting", pattern: /\b(gst|bas|tax|invoice|deduction|depreciation|payg)\b/i },
  { category: "business", pattern: /\b(price|cost|payment|invoice|deadline|supplier|customer|shortage|margin)\b/i },
  { category: "technical", pattern: /\b(usb|usb-c|dram|sbc|raspberry pi|microcontroller|gemini|agent|api|m\.2|nvme|cpu|gpu|ai)\b/i },
];

const STOP_TERMS = new Set([
  "and",
  "are",
  "but",
  "for",
  "from",
  "that",
  "the",
  "this",
  "with",
  "you",
  "your",
  "they",
  "there",
  "about",
  "because",
  "meeting",
  "thank",
  "thanks",
]);

export function normalizeKeyTermsForDisplay(value: unknown, transcriptText = ""): KeyTermExplanation[] {
  const rawItems = Array.isArray(value) ? value : [];
  const items: KeyTermExplanation[] = [];
  const seen = new Set<string>();

  for (const item of rawItems) {
    const source = asRecord(item);
    const term = typeof item === "string" ? item.trim() : stringValue(source.term || source.name || source.title);
    if (!term) continue;
    const key = normalizeTermKey(term);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const explanation = stringValue(source.explanation_zh || source.explanation || source.zh);
    const category = normalizeCategory(source.category) || inferCategory(term, transcriptText);
    items.push({
      term,
      explanation_zh: explanation || fallbackExplanation(term, category),
      suggested_question_en: optionalString(source.suggested_question_en || source.question_en || source.question),
      category,
    });
  }

  return items.slice(0, 8);
}

export function extractFallbackKeyTermsFromTranscript(items: TranscriptSegment[] | string, maxTerms = 5): KeyTermExplanation[] {
  const text = typeof items === "string" ? items : items.map((item) => item.text).join(" ");
  const candidates = new Map<string, string>();
  const patterns = [
    /\bUSB-C\b/gi,
    /\bRaspberry\s+Pi\b/gi,
    /\bmicrocontroller\b/gi,
    /\bGoogle\s+Gemini\b/gi,
    /\bAI\s+agent\b/gi,
    /\bDRAM\s+shortage\b/gi,
    /\bSBC\b/g,
    /\bM\.2\b/gi,
    /\bNVMe\b/gi,
    /\b[A-Z][A-Za-z0-9+.-]*(?:\s+[A-Z][A-Za-z0-9+.-]*){0,2}\b/g,
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const term = match[0].trim().replace(/\s+/g, " ");
      const key = normalizeTermKey(term);
      if (!key || STOP_TERMS.has(key) || term.length < 3) continue;
      candidates.set(key, term);
      if (candidates.size >= maxTerms * 2) break;
    }
    if (candidates.size >= maxTerms * 2) break;
  }

  return [...candidates.values()].slice(0, maxTerms).map((term) => {
    const category = inferCategory(term, text);
    return {
      term,
      explanation_zh: fallbackExplanation(term, category),
      category,
    };
  });
}

function fallbackExplanation(term: string, category?: KeyTermExplanation["category"]): string {
  if (!category) return "待解释";
  const prefix: Record<string, string> = {
    technical: "技术术语",
    business: "商业术语",
    legal: "法律相关术语",
    medical: "医疗相关术语",
    accounting: "会计/税务相关术语",
    general: "当前讨论中的关键词",
  };
  return `${prefix[category] ?? "当前讨论中的关键词"}：${term}。`;
}

function inferCategory(term: string, context: string): KeyTermExplanation["category"] {
  const sample = `${term} ${context}`;
  for (const item of CATEGORY_WORDS) {
    if (item.pattern.test(sample)) return item.category;
  }
  return "general";
}

function normalizeCategory(value: unknown): KeyTermExplanation["category"] | undefined {
  const text = stringValue(value).toLowerCase().replace(/\s+/g, "_");
  if (["technical", "business", "legal", "medical", "accounting", "general"].includes(text)) return text;
  return undefined;
}

function normalizeTermKey(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}+.-]+/gu, " ").trim();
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

import { extractFallbackKeyTermsFromTranscript, normalizeKeyTermsForDisplay } from "@escopilot/model-router";
import type { TranscriptSegment } from "@escopilot/shared";

const errors: string[] = [];
function assert(condition: unknown, message: string): void {
  if (!condition) errors.push(message);
}

const strings = normalizeKeyTermsForDisplay(["USB-C", "DRAM shortage", "USB-C"]);
assert(strings.length === 2, "string array key_terms did not normalize and dedupe");
assert(strings[0]?.term === "USB-C", "string term was not preserved");
assert(Boolean(strings[0]?.explanation_zh), "string term missing fallback explanation");

const explicit = normalizeKeyTermsForDisplay([{ term: "USB-C", explanation_zh: "一种通用连接标准。", category: "technical" }]);
assert(explicit[0]?.explanation_zh === "一种通用连接标准。", "explanation_zh was not preserved");
assert(explicit[0]?.category === "technical", "category was not preserved");

const aliases = normalizeKeyTermsForDisplay([{ name: "Raspberry Pi", explanation: "小型单板电脑。", suggested_question_en: "Which model is it?" }]);
assert(aliases[0]?.term === "Raspberry Pi", "name alias did not map to term");
assert(aliases[0]?.explanation_zh === "小型单板电脑。", "explanation alias did not map to explanation_zh");
assert(aliases[0]?.suggested_question_en === "Which model is it?", "suggested question was not preserved");

const missingExplanation = normalizeKeyTermsForDisplay([{ term: "Google Gemini" }]);
assert(missingExplanation[0]?.explanation_zh !== "", "missing explanation did not get fallback text");

const transcript: TranscriptSegment[] = [{
  id: "t1",
  sessionId: "s1",
  speaker: "remote",
  source: "manual",
  language: "en",
  text: "The device uses USB-C with a Raspberry Pi microcontroller, and Google Gemini controls the AI agent.",
  createdAt: new Date().toISOString(),
}];
const fallback = extractFallbackKeyTermsFromTranscript(transcript, 5);
const fallbackTerms = fallback.map((term) => term.term.toLowerCase());
assert(fallbackTerms.some((term) => term.includes("usb-c")), "fallback did not extract USB-C");
assert(fallbackTerms.some((term) => term.includes("raspberry pi")), "fallback did not extract Raspberry Pi");
assert(fallback.every((term) => term.explanation_zh), "fallback terms missing display explanations");

if (errors.length) {
  console.error("smoke:model:keyterms-normalize failed:");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(JSON.stringify({
  ok: true,
  stringTerms: strings,
  aliasTerms: aliases,
  fallbackTerms: fallback,
}, null, 2));

import {
  friendlyModelError,
  hasUsefulModelContent,
  normalizeRiskLevel,
  normalizeTone,
  parseModelTaskResponseDetailed,
  salvageModelTaskResponse,
} from "@escopilot/model-router";

const errors: string[] = [];

function assert(condition: unknown, message: string): void {
  if (!condition) errors.push(message);
}

const normalized = parseModelTaskResponseDetailed(JSON.stringify({
  summary_zh: "需要确认额外电气工程的变更、费用和工期影响。",
  risk_level: "surprising",
  key_terms: "not an array",
  reply_options: [
    { label_zh: "表达担心", english: "Could you clarify the cost impact before I agree?", tone: "concern" },
    { label_zh: "下一步", english: "Could you send the next steps in writing?", tone: "next_step" },
    { label_zh: "空回复", english: "", tone: "direct" },
    { label_zh: "直接", english: "I need this confirmed in writing.", tone: "direct" },
    { label_zh: "多余", english: "This should be capped at six.", tone: "unknown tone" },
    { label_zh: "第六个", english: "This sixth option should still appear.", tone: "neutral" },
    { label_zh: "第七个", english: "This seventh option should not appear.", tone: "neutral" },
  ],
}));

assert(normalizeTone("concern") === "clarify", "tone concern did not normalize to clarify");
assert(normalizeTone("question") === "clarify", "tone question did not normalize to clarify");
assert(normalizeTone("cautious") === "conservative", "tone cautious did not normalize to conservative");
assert(normalizeTone("assertive") === "firm", "tone assertive did not normalize to firm");
assert(normalizeTone("action") === "progress", "tone action did not normalize to progress");
assert(normalizeTone("unexpected") === "neutral", "unknown tone did not normalize to neutral");
assert(normalizeRiskLevel("surprising") === "none", "invalid risk level did not normalize to none");
assert(normalized.response.risk_level === "none", "parsed invalid risk level did not become none");
assert(normalized.response.reply_options[0]?.tone === "clarify", "reply option tone concern was not normalized");
assert(normalized.response.reply_options.length === 6, "reply options were not capped to six");
assert(!normalized.response.reply_options.some((item) => !item.english.trim()), "empty reply option was not dropped");
assert(Array.isArray(normalized.response.key_terms) && normalized.response.key_terms.length === 0, "non-array key_terms did not normalize to []");

const partial = salvageModelTaskResponse({
  session_summary_zh: "已经讨论了 variation、完工日期和最终发票。",
  risk_level: "mystery",
  reply_options: [{ english: "Could you please put that in writing?", tone: "ask" }],
});
const partialWithSource = { ...partial, resultSource: "provider_partial" as const };
assert(hasUsefulModelContent(partial), "salvaged partial result was not considered useful");
assert(partialWithSource.resultSource === "provider_partial", "partial provider result became fallback");
assert(partialWithSource.risk_level === "none", "partial invalid risk level did not normalize to none");
assert(partialWithSource.reply_options[0]?.tone === "clarify", "partial reply tone ask did not normalize to clarify");

const friendly = friendlyModelError("reply_options");
assert(!/Invalid model JSON|zod|parse failed|Unterminated|schema/i.test(friendly), "friendly model error leaks raw parser details");

if (errors.length) {
  console.error("smoke:model:normalize failed:");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(JSON.stringify({
  ok: true,
  toneConcern: normalized.response.reply_options[0]?.tone,
  invalidRiskLevel: normalized.response.risk_level,
  replyOptionCount: normalized.response.reply_options.length,
  partialResultSource: partialWithSource.resultSource,
  liveUiErrorSafe: friendly,
}, null, 2));

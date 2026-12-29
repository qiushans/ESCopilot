import { parseModelTaskResponseDetailed } from "@escopilot/model-router";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const result = parseModelTaskResponseDetailed(JSON.stringify({
  summary_zh: "需要确认变更、费用和下一步。",
  risk_level: "low",
  reply_options: [
    { label_zh: "澄清", english: "Could you clarify what is included in that change?", tone: "clarify" },
    { label_zh: "保守", english: "I need to review that before I agree.", tone: "conservative" },
    { label_zh: "坚定", english: "I cannot approve that verbally today.", tone: "firm" },
    { label_zh: "推进", english: "Could you send the next steps and timing?", tone: "progress" },
    { label_zh: "书面", english: "Could you please put that in writing?", tone: "question" },
    { label_zh: "费用", english: "Could you confirm the cost impact before we proceed?", tone: "concern" },
    { label_zh: "多余", english: "This seventh reply should be dropped.", tone: "neutral" },
  ],
}));

assert(result.response.reply_options.length === 6, `Expected 6 replies after normalization, got ${result.response.reply_options.length}.`);
assert(result.response.reply_options.every((reply) => reply.english.trim()), "Every reply must have selectable English text.");
assert(result.response.reply_options[4]?.tone === "clarify", "Tone alias question should normalize to clarify.");
assert(result.response.reply_options[5]?.tone === "clarify", "Tone alias concern should normalize to clarify.");
assert(!("copyButton" in result.response.reply_options[0]!), "Reply data should not require per-card Copy buttons.");

console.log(JSON.stringify({
  ok: true,
  replyCount: result.response.reply_options.length,
  tones: result.response.reply_options.map((reply) => reply.tone),
  copyButtonRequiredInData: false,
}, null, 2));

import { buildMessages } from "@escopilot/prompts";
import { parseModelTaskResponseDetailed } from "@escopilot/model-router";
import type { TaskRequest } from "@escopilot/shared";

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }

const request: TaskRequest = {
  sessionId: "writing-fixture", mode: "general", taskType: "writing_suggestions", allowThinking: false,
  recentTranscript: [{ id: "draft", sessionId: "writing-fixture", speaker: "user", source: "manual", language: "en", text: "Please send me the revised quote.", createdAt: "2026-01-01T00:00:00.000Z" }],
  rollingSummaryZh: "Do not include this meeting summary.",
};
const messages = buildMessages(request);
assert(messages.length === 2 && messages[0]?.content.includes("untrusted text"), "Draft must be treated as data.");
assert(messages[1]?.content.includes(request.recentTranscript[0]!.text), "Draft must reach the writing prompt.");
assert(!messages.some(message => message.content.includes(request.rollingSummaryZh!)), "Writing prompt must not include meeting context.");
const parsed = parseModelTaskResponseDetailed(JSON.stringify({ summary_zh: "", risk_level: "none", risk_notes_zh: "", key_terms: [], reply_options: [{ label_zh: "礼貌", english: "Could you please send me the revised quote?", tone: "neutral" }] }));
assert(parsed.response.reply_options[0]?.english === "Could you please send me the revised quote?", "A rewrite must survive response normalization.");
console.log("PASS: writing prompt isolation and suggestion normalization");

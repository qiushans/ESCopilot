import assert from "node:assert/strict";
import { buildMessages } from "../packages/prompts/src/index";
import { reasoningMessages } from "../packages/model-router/src/reasoning/prompt";

const correction = "转写更正：不是周三，是周四。";
const segment = { id: "test", sessionId: "test", speaker: "unknown" as const, source: "manual" as const,
  language: "zh" as const, text: correction, createdAt: new Date().toISOString() };
const instruction = "请重点关注截止日期。";
const messages = buildMessages({ sessionId: "test", mode: "general", taskType: "realtime_summary",
  recentTranscript: [segment], userInstruction: instruction });
assert.ok(messages.some(m => m.content.includes(correction)));
assert.ok(messages.some(m => m.content.includes(instruction)));
assert.ok(messages[0]?.content.includes("转写更正"));
const copilot = reasoningMessages({ action: "manual", effort: "low", query: instruction,
  context: {sessionId:"test",mode:"general",goal:"",notes:"",rollingSummary:"",recentTranscript:[segment],
    facts:[],openQuestions:[],confirmedFacts:[],disputedFacts:[],commitments:[],decisions:[],nextActions:[]} });
assert.ok(copilot[0]?.content.includes("转写更正"));
assert.ok(copilot[1]?.content.includes(instruction));
assert.ok(copilot[1]?.content.includes(correction));
console.log("PASS: correction and user instruction are included in both model routes.");

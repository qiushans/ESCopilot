import path from "node:path";
import dotenv from "dotenv";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import type { TaskRequest, TranscriptSegment } from "@escopilot/shared";

dotenv.config({ path: path.join(process.cwd(), ".env") });

const transcript: TranscriptSegment[] = [
  {
    id: "general-tech-1",
    sessionId: "smoke-general-summary",
    speaker: "remote",
    source: "manual",
    language: "en",
    text: "Google Gemini is being tested as an AI agent for a Raspberry Pi project. The device uses USB-C power and a small microcontroller.",
    createdAt: new Date().toISOString(),
  },
  {
    id: "general-tech-2",
    sessionId: "smoke-general-summary",
    speaker: "remote",
    source: "manual",
    language: "en",
    text: "There is also a DRAM shortage that may affect availability of the SBC board, but no purchase decision has been made yet.",
    createdAt: new Date().toISOString(),
  },
];

const request: TaskRequest = {
  sessionId: "smoke-general-summary",
  mode: "general",
  taskType: "realtime_summary",
  provider: "home-qwen-llamacpp",
  allowCloudFallback: false,
  allowThinking: false,
  meetingGoalZh: "Understand a general technology discussion neutrally.",
  rollingSummaryZh: "",
  recentTranscript: transcript,
  relevantMemory: [],
  userInstruction: "General technology discussion. Summarize neutrally and include relevant key terms.",
};

async function main(): Promise<void> {
  const result = await new ModelRouter(settingsFromEnv()).run(request);
  const combined = [
    result.summary_zh,
    result.risk_notes_zh,
    ...(result.key_points_zh ?? []),
    ...result.key_terms.map((term) => `${term.term} ${term.explanation_zh}`),
  ].join("\n").toLowerCase();

  if (result.resultSource !== "provider" && result.resultSource !== "provider_partial") {
    throw new Error(`Home Qwen did not return provider output: ${result.resultSource} ${result.providerError ?? ""}`);
  }
  if (/unrelated to (construction|builder)|not related to (construction|builder)|unrelated.*builder|施工|装修|建筑/.test(combined)) {
    throw new Error("General summary incorrectly treated the technology topic as unrelated to construction/builder context.");
  }
  if (!["none", "low"].includes(result.risk_level)) {
    throw new Error(`General technology transcript should have none/low risk, got ${result.risk_level}.`);
  }
  const termText = result.key_terms.map((term) => term.term.toLowerCase()).join(" ");
  if (!/(google gemini|usb-c|raspberry pi|microcontroller|dram|sbc|ai agent)/.test(termText)) {
    throw new Error(`Expected at least one relevant technology key term, got: ${termText || "(none)"}`);
  }

  console.log(JSON.stringify({
    ok: true,
    mode: request.mode,
    resultSource: result.resultSource,
    providerId: result.providerId,
    riskLevel: result.risk_level,
    summaryZh: result.summary_zh,
    keyTerms: result.key_terms,
  }, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

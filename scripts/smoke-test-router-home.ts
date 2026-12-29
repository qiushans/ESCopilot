import { resolve } from "node:path";
import dotenv from "dotenv";
import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import type { ModelTaskResponse, TaskRequest } from "@escopilot/shared";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

const request: TaskRequest = {
  sessionId: "router-home-smoke",
  mode: "builder",
  taskType: "realtime_summary",
  provider: "home-qwen-llamacpp",
  allowCloudFallback: false,
  allowThinking: false,
  meetingGoalZh: "Test Home Qwen with a real construction meeting transcript.",
  recentTranscript: [
    {
      id: "t1",
      sessionId: "router-home-smoke",
      speaker: "remote",
      source: "manual",
      language: "en",
      text: "We need to issue a variation for the additional electrical work. It may affect the completion date and the final invoice.",
      createdAt: new Date().toISOString(),
    },
  ],
};

async function main(): Promise<void> {
  const router = new ModelRouter(settingsFromEnv());
  const result = await router.run(request);
  assertHomeResult(result);
  console.log(JSON.stringify(result, null, 2));
}

function assertHomeResult(result: ModelTaskResponse): void {
  const errors: string[] = [];
  if (!result.summary_zh.trim()) errors.push("summary_zh is empty");
  if (!["none", "low", "medium", "high"].includes(result.risk_level)) errors.push(`invalid risk_level: ${result.risk_level}`);
  if (result.reply_options.length < 2) errors.push(`reply_options length is ${result.reply_options.length}`);
  if (/mock/i.test(result.risk_notes_zh)) errors.push("risk_notes_zh contains mock");
  if (result.summary_zh.includes("模拟输出")) errors.push("summary_zh contains 模拟输出");
  if (result.resultSource !== "provider") errors.push(`resultSource is ${result.resultSource ?? "missing"}`);
  if (result.providerId !== "home-qwen-llamacpp") errors.push(`providerId is ${result.providerId ?? "missing"}`);

  if (errors.length) {
    console.error(JSON.stringify(result, null, 2));
    throw new Error(`Home router smoke assertions failed: ${errors.join("; ")}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

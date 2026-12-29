import { ModelRouter, settingsFromEnv } from "@escopilot/model-router";
import type { TaskRequest } from "@escopilot/shared";

const router = new ModelRouter(settingsFromEnv());
const request: TaskRequest = {
  sessionId: "smoke",
  mode: "builder",
  taskType: "realtime_summary",
  provider: "mock-llm",
  allowCloudFallback: false,
  meetingGoalZh: "测试模型 JSON 输出。",
  recentTranscript: [
    {
      id: "t1",
      sessionId: "smoke",
      speaker: "remote",
      source: "manual",
      language: "en",
      text: "We need to issue a variation for the additional electrical work.",
      createdAt: new Date().toISOString(),
    },
  ],
};
console.log(JSON.stringify(await router.run(request), null, 2));

import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore } from "@escopilot/memory";
import { settingsFromEnv } from "@escopilot/model-router";
import { buildMessages } from "@escopilot/prompts";
import type { ESCopilotMode, TaskRequest, TranscriptSegment } from "@escopilot/shared";

const errors: string[] = [];
function assert(condition: unknown, message: string): void {
  if (!condition) errors.push(message);
}

function title(mode: ESCopilotMode): string {
  const label = mode === "court-safe" ? "Court Safe" : `${mode.charAt(0).toUpperCase()}${mode.slice(1)}`;
  return `E&S Copilot ${label} session`;
}

const dbPath = join(tmpdir(), `escopilot-mode-sync-${Date.now()}.db`);
const memory = new MemoryStore({ dbPath });

try {
  const settings = settingsFromEnv({ ...process.env, ESCOPILOT_DEFAULT_MODE: "" });
  assert(settings.defaultMode === "general", "settingsFromEnv did not default to general mode");

  const created = memory.createSession({
    mode: settings.defaultMode,
    title: title(settings.defaultMode),
    meetingGoalZh: "General meeting context.",
  });
  assert(created.mode === "general", "new default session was not general");
  assert(!created.title.toLowerCase().includes("builder"), "general session title contains builder");

  const builder = memory.updateSessionMode({
    sessionId: created.id,
    mode: "builder",
    title: title("builder"),
    meetingGoalZh: "Builder context.",
  });
  assert(builder?.mode === "builder", "session mode did not update to builder");
  assert(builder?.title.includes("Builder"), "builder session title did not update");

  const general = memory.updateSessionMode({
    sessionId: created.id,
    mode: "general",
    title: title("general"),
    meetingGoalZh: "General context.",
  });
  assert(general?.mode === "general", "session mode did not update back to general");
  assert(general?.title.includes("General"), "general session title did not update");
  assert(!general?.title.toLowerCase().includes("builder"), "general session label still says builder");

  const transcript: TranscriptSegment[] = [{
    id: "seg1",
    sessionId: created.id,
    speaker: "remote",
    source: "manual",
    language: "en",
    text: "Google Gemini is adding USB-C support for this AI agent demo.",
    createdAt: new Date().toISOString(),
  }];
  const request: TaskRequest = {
    sessionId: created.id,
    mode: "general",
    taskType: "realtime_summary",
    provider: "home-qwen-llamacpp",
    allowCloudFallback: false,
    allowThinking: false,
    meetingGoalZh: general?.meetingGoalZh,
    rollingSummaryZh: general?.rollingSummaryZh,
    recentTranscript: transcript,
    relevantMemory: [],
  };
  const prompt = buildMessages(request).map((message) => message.content).join("\n");
  assert(prompt.includes("Mode: general English meeting"), "prompt did not receive general mode");
  assert(!prompt.includes("Mode: builder / construction"), "general prompt contains builder guidance");

  if (errors.length) {
    console.error("smoke:mode:context-sync failed:");
    for (const error of errors) console.error(`- ${error}`);
    process.exit(1);
  }

  console.log(JSON.stringify({
    ok: true,
    defaultMode: settings.defaultMode,
    finalSessionMode: general?.mode,
    finalSessionTitle: general?.title,
    promptContext: "general",
  }, null, 2));
} finally {
  memory.close();
  rmSync(dbPath, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
  rmSync(`${dbPath}-wal`, { force: true });
}

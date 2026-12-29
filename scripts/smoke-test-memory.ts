import { MemoryStore } from "@escopilot/memory";

const store = new MemoryStore({ dbPath: "./storage/smoke.db", encryptionSecret: process.env.ESCOPILOT_MEMORY_KEY });
const session = store.createSession({ mode: "builder", meetingGoalZh: "测试 memory" });
store.addTranscript({ sessionId: session.id, speaker: "remote", source: "manual", language: "en", text: "Please send the variation in writing." });
console.log(store.getSession(session.id));
console.log(store.getRecentTranscript(session.id));
store.deleteSession(session.id);
store.close();

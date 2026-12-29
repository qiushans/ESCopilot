import type { ESCopilotApi } from "../../preload";

declare global {
  interface Window { escopilot: ESCopilotApi; }
}
export {};

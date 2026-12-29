import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { settingsFromEnv } from "@escopilot/model-router";
import { fileExistsWithData, startAudioSidecar, SidecarSkipError, waitForChunkOrError } from "./audio-sidecar-client";

dotenv.config({ path: resolve(process.env.ESCOPILOT_ENV_PATH ?? resolve(process.cwd(), ".env")) });

async function main(): Promise<void> {
  console.log("Speak during this 15 second microphone capture test.");
  const settings = settingsFromEnv();
  const outputDir = resolve(process.cwd(), settings.audioTempDir);
  mkdirSync(outputDir, { recursive: true });

  const client = await startAudioSidecar();
  try {
    client.send({
      cmd: "start",
      sessionId: `smoke-mic-${Date.now()}`,
      sources: ["mic"],
      chunkSeconds: 12,
      overlapMs: 0,
      sampleRate: 16000,
      channels: 1,
      outputDir,
      vadEnabled: false,
      vadRmsThreshold: settings.audioVadRmsThreshold,
    });
    let chunk;
    try {
      chunk = await waitForChunkOrError(client, 25000);
    } catch (err) {
      throw new Error(`${err instanceof Error ? err.message : String(err)}. No microphone audio chunk was produced; speak during the test and check that Windows exposes a microphone input.`);
    }
    client.send({ cmd: "stop" });
    if (!fileExistsWithData(chunk.path)) throw new Error(`Chunk file missing or empty: ${chunk.path}`);
    console.log(JSON.stringify({ source: chunk.source, path: chunk.path, durationMs: chunk.durationMs, rms: chunk.rms, actualFormat: chunk.actualFormat }, null, 2));
  } finally {
    await client.shutdown();
  }
}

main().catch((err) => {
  if (err instanceof SidecarSkipError) {
    console.log(err.message);
    process.exit(err.exitCode);
  }
  console.error(err);
  process.exit(1);
});

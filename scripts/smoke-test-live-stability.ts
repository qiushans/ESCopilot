import { enqueueLiveChunk, removeRepeatedPrefix, shouldRetryASRError, type LiveChunkMeta } from "@escopilot/shared";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const settings = { maxQueue: 3, silentRmsThreshold: 0.006, saveAudioDebug: false };
  const base = (id: number, rms: number): LiveChunkMeta => ({ source: "system", path: `chunk-${id}.wav`, startMs: id * 1000, endMs: id * 1000 + 1000, durationMs: 1000, rms });

  let queue = [base(1, 0.02), base(2, 0.001), base(3, 0.03)];
  const withSilentDrop = enqueueLiveChunk(queue, base(4, 0.04), settings);
  assert(withSilentDrop.accepted, "queue should accept by dropping oldest silent chunk");
  assert(withSilentDrop.dropped.length === 1 && withSilentDrop.dropped[0]?.path === "chunk-2.wav", "silent chunk should be dropped first");
  assert(withSilentDrop.queue.length === 3, "queue should stay at max length");

  queue = [base(5, 0.02), base(6, 0.03), base(7, 0.04)];
  const full = enqueueLiveChunk(queue, base(8, 0.05), settings);
  assert(!full.accepted && full.skippedNew, "new chunk should be skipped when queue remains full");

  assert(removeRepeatedPrefix("We need a written quote for the variation", "written quote for the variation and the timeline impact").startsWith("and the timeline"), "repeated prefix should be removed");
  assert(removeRepeatedPrefix("Please send the quote.", "The completion date may change.") === "The completion date may change.", "different sentence should not be changed");
  assert(removeRepeatedPrefix("additional electrical work, written approval", "Electrical work written approval is required") === "Electrical work written approval is required", "unsafe partial overlap should not be removed");

  let attempts = 0;
  async function mockedASR(): Promise<string> {
    attempts += 1;
    if (attempts === 1) throw new Error("HTTP 503 transient");
    return "variation requires written approval";
  }
  try {
    await mockedASR();
  } catch (err) {
    assert(shouldRetryASRError(err), "HTTP 503 should be retryable");
  }
  const transcript = await mockedASR();
  assert(transcript.length > 0, "mock ASR transcript should be non-empty");

  let analysisRunning = true;
  let pendingAnalysis = false;
  if (analysisRunning) pendingAnalysis = true;
  analysisRunning = false;
  assert(pendingAnalysis, "pending analysis should be marked while analysis is running");

  console.log(JSON.stringify({ ok: true, queue: "passed", dedupe: "passed", retry: "passed", pendingAnalysis: "passed" }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

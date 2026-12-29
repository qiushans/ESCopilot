import assert from "node:assert/strict";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AsrBudget } from "../packages/memory/src/asrBudget";
import { OpenAiAsr } from "../packages/asr-router/src/openai";
import { assertAudioPolicy, needsChineseTranslation } from "../packages/shared/src/live";
import { callOpenAICompatible } from "../packages/model-router/src/openaiCompatible";
import { settingsFromEnv } from "../packages/model-router/src/config";
import type { AudioChunk } from "../packages/asr-router/src/index";

async function main() {
  const folder = mkdtempSync(join(tmpdir(), "escopilot-asr-test-"));
  const file = join(folder, "test.sqlite");
  const first = new AsrBudget(file), second = new AsrBudget(file);
  try {
    assert.equal(needsChineseTranslation({ language: "zh", text: "大家下午好。" }), false);
    assert.equal(needsChineseTranslation({ language: "zh", text: "我们用 OpenAI 的 API。" }), false);
    assert.equal(settingsFromEnv({ESCOPILOT_DEFAULT_MODE:"builder"}).defaultMode, "general");
    assert.equal(settingsFromEnv({ESCOPILOT_DEFAULT_MODE:"court-safe"}).defaultMode, "court-safe");
    assert.equal(needsChineseTranslation({ language: "unknown", text: "不用翻译这一句。" }), false);
    assert.equal(needsChineseTranslation({ language: "en", text: "这句话仍然是中文。" }), false);
    assert.equal(needsChineseTranslation({ language: "unknown", text: "我们用 OpenAI 的 API。" }), false);
    for (const [text, language] of [["Please confirm by Friday.", "zh"], ["中文以后 please confirm.", "mixed"], ["ありがとう", "mixed"], ["Bonjour", "unknown"]]) {
      assert.equal(needsChineseTranslation({ text: text!, language: language! }), true);
    }
    assert.throws(() => assertAudioPolicy("court-safe", "local-qwen3-asr"));
    assert.throws(() => assertAudioPolicy("doctor", "openai-gpt-transcribe"));
    assert.throws(() => assertAudioPolicy("lawyer", "groq-whisper-large-v3"));
    assert.doesNotThrow(() => assertAudioPolicy("general", "openai-gpt-transcribe"));

    const wav = Buffer.alloc(44 + 32000);
    wav.write("RIFF"); wav.writeUInt32LE(wav.length-8,4); wav.write("WAVEfmt ",8);
    wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
    wav.writeUInt32LE(16000,24); wav.writeUInt32LE(32000,28); wav.writeUInt16LE(2,32);
    wav.writeUInt16LE(16,34); wav.write("data",36); wav.writeUInt32LE(32000,40);
    const chunk: AudioChunk = {sessionId:"fixture",speaker:"unknown",source:"openai",mimeType:"audio/wav",fileName:"room.wav",data:wav,language:"auto",startMs:8000};
    let calls = 0;
    const provider = new OpenAiAsr("fixture-only", first, async (url, init) => {
      calls++;
      assert.equal(url, "https://api.openai.com/v1/audio/transcriptions");
      const body = init!.body as FormData;
      assert.equal(body.get("model"), "gpt-transcribe");
      assert.equal(body.has("languages[]"), false);
      assert.equal((body.get("file") as Blob).size, wav.length);
      if (calls === 2) throw new Error("network lost");
      return Response.json({text:"Hello",languages:[{code:"en"}]});
    });
    const received = await provider.transcribe(chunk);
    assert.equal(received.language, "en");
    assert.equal(received.segments[0]?.endMs, 9000);
    await assert.rejects(provider.transcribe({...chunk,data:Buffer.alloc(20)}), /WAV/);
    await assert.rejects(provider.transcribe(chunk), /network lost/);
    assert.equal(second.used(), .01);
    second.reserve(19998 * 60000);
    await assert.rejects(provider.transcribe(chunk), /budget reached/);
    assert.equal(calls, 2);
    assert.equal(first.used(), 100);
    const reopened = new AsrBudget(file);
    try { assert.equal(reopened.used(), 100); } finally { reopened.close(); }
    const boundary = new Date("2040-03-31T23:59:50Z");
    second.reserve(8000, boundary);
    assert.equal(first.used(new Date("2040-04-01T00:00:02Z")), .005);
    await assert.rejects(callOpenAICompatible({provider:{id:"online-api",label:"test",baseUrl:"https://api.openai.com/v1",model:"test",timeoutMs:500,supportsJsonMode:false,supportsThinkingToggle:false},messages:[],thinking:false,temperature:0,maxTokens:1}), /Paid OpenAI text calls are disabled/);
    console.log("PASS: multilingual routing, privacy gates, audio form, shared durable budget, charge on retry, reject before upload, UTC rollover and paid text guard. No network requests.");
  } finally {
    first.close(); second.close();
    rmSync(file);
    rmdirSync(folder);
  }
}
main().catch(error => {console.error(error);process.exitCode=1;});

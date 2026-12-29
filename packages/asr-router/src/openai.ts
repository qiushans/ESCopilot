import type { ASRProvider, ASRTranscript, AudioChunk } from "./index";

export interface AudioBudget { reserve(ms: number): void; used(): number }

// Only send canonical PCM. Compressed inputs and ambiguous WAV headers cannot
// provide a trustworthy pre-upload duration; Groq still supports file imports.
export function meteredWav(input: Buffer) {
  const invalid = () => new Error("OpenAI ASR requires a valid PCM16 WAV (up to 25 MB). Use Groq for other files.");
  if (input.length < 44 || input.length > 25_000_000 || input.toString("ascii",0,4) !== "RIFF" || input.toString("ascii",8,12) !== "WAVE" || input.readUInt32LE(4) !== input.length-8) throw invalid();
  let rate = 0, channels = 0;
  let pcm: Buffer | undefined;
  for (let i=12; i+8<=input.length;) {
    const id=input.toString("ascii",i,i+4), size=input.readUInt32LE(i+4), start=i+8;
    if (start+size>input.length) throw invalid();
    if (id==="fmt ") {
      if (rate || size<16 || input.readUInt16LE(start)!==1 || input.readUInt16LE(start+14)!==16) throw invalid();
      channels=input.readUInt16LE(start+2); rate=input.readUInt32LE(start+4);
      if (![1,2].includes(channels) || rate<8000 || rate>192000 || input.readUInt16LE(start+12)!==channels*2 || input.readUInt32LE(start+8)!==rate*channels*2) throw invalid();
    } else if (id==="data") {
      if (pcm) throw invalid();
      pcm=input.subarray(start,start+size);
    }
    i=start+size+(size%2);
  }
  if (!rate || !pcm?.length || pcm.length%(channels*2)) throw invalid();
  const header=Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(pcm.length+36,4); header.write("WAVEfmt ",8); header.writeUInt32LE(16,16);
  header.writeUInt16LE(1,20); header.writeUInt16LE(channels,22); header.writeUInt32LE(rate,24); header.writeUInt32LE(rate*channels*2,28);
  header.writeUInt16LE(channels*2,32); header.writeUInt16LE(16,34); header.write("data",36); header.writeUInt32LE(pcm.length,40);
  return { data: Buffer.concat([header,pcm]), ms: Math.ceil(pcm.length*1000/(rate*channels*2)) };
}

export class OpenAiAsr implements ASRProvider {
  readonly id = "openai-gpt-transcribe";
  readonly label = "OpenAI GPT Transcribe";
  constructor(private key?: string, private budget?: AudioBudget, private send: typeof fetch = fetch) {}
  async health() {
    try {
      if (!this.key) return { providerId: this.id, ok: false, message: "OPENAI_API_KEY missing." };
      if (!this.budget) throw new Error();
      const used = this.budget.used();
      return { providerId: this.id, ok: used < 100, message: `UTC month reserved: USD ${used.toFixed(3)} / 100 (local check)` };
    } catch {
      return { providerId: this.id, ok: false, message: "OpenAI budget unavailable; upload blocked." };
    }
  }
  async transcribe(chunk: AudioChunk): Promise<ASRTranscript> {
    if (!this.key) throw new Error("OPENAI_API_KEY missing.");
    if (!this.budget) throw new Error("OpenAI budget unavailable; upload blocked.");
    const wav = meteredWav(chunk.data);
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(wav.data)], {type:"audio/wav"}), "speech.wav");
    form.append("model","gpt-transcribe");
    if (chunk.language && chunk.language!=="auto") form.append("languages[]",chunk.language);
    try {
      this.budget.reserve(wav.ms);
    } catch (err) {
      if (err instanceof Error && err.message.includes("budget reached")) throw err;
      throw new Error("OpenAI budget unavailable; upload blocked.");
    }
    const res = await this.send("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST", redirect: "error", headers: { Authorization: `Bearer ${this.key}` },
      body: form, signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`OpenAI ASR HTTP ${res.status}`);
    const json = await res.json() as { text?: string; languages?: { code?: string }[] };
    if (typeof json.text !== "string") throw new Error("OpenAI returned an invalid transcription response.");
    const text = json.text.trim();
    const codes = json.languages?.map(l => l.code?.toLowerCase().split("-")[0] ?? "") ?? [];
    const language = !codes.length ? "unknown"
      : codes.every(c => ["zh","yue","cmn","zho"].includes(c)) ? "zh"
      : codes.every(c => c === "en" || c === "eng") ? "en" : "mixed";
    const startMs = chunk.startMs ?? 0;
    return { providerId: this.id, model: "gpt-transcribe", text, language,
      segments: text ? [{ text, startMs, endMs: startMs + wav.ms }] : [] };
  }
}

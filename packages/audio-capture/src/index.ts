export type CaptureSource = "system-loopback" | "microphone";
export interface AudioDeviceInfo { id: string; label: string; source: CaptureSource; isDefault?: boolean; }
export interface CapturedPcmChunk { source: CaptureSource; sampleRate: number; channels: number; data: Buffer; timestampMs: number; }
export interface AudioCaptureController { listDevices(): Promise<AudioDeviceInfo[]>; start(onChunk: (chunk: CapturedPcmChunk) => void): Promise<void>; stop(): Promise<void>; }
export class AudioCaptureNotImplemented implements AudioCaptureController {
  async listDevices(): Promise<AudioDeviceInfo[]> { return [{ id: "mock-system", label: "Mock System Loopback", source: "system-loopback", isDefault: true }, { id: "mock-mic", label: "Mock Microphone", source: "microphone", isDefault: true }]; }
  async start(): Promise<void> { throw new Error("Windows WASAPI audio capture is not implemented yet. Use manual transcript mode first."); }
  async stop(): Promise<void> {}
}

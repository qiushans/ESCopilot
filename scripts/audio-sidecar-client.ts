import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

export type LiveAudioSource = "system" | "mic";

export interface AudioDeviceInfo {
  id: string;
  name: string;
  kind: LiveAudioSource;
}

export interface AudioChunkEvent {
  type: "chunk";
  source: LiveAudioSource;
  path: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  rms: number;
  final?: boolean;
  peak?: number;
  sampleCount?: number;
  fileSize?: number;
  wavHeaderValid?: boolean;
  actualFormat?: unknown;
}

export type AudioSidecarEvent =
  | { type: "ready"; version: string }
  | { type: "device-list"; devices: AudioDeviceInfo[] }
  | { type: "level"; source: LiveAudioSource; rms: number; peak: number }
  | AudioChunkEvent
  | { type: "error"; message: string; details?: string }
  | { type: "stopped"; reason: string }
  | { type: string; [key: string]: unknown };

type EventPredicate<T extends AudioSidecarEvent> = (event: AudioSidecarEvent) => event is T;

export class SidecarSkipError extends Error {
  readonly exitCode = 2;
}

export class AudioSidecarClient {
  private events: AudioSidecarEvent[] = [];
  private listeners: Array<(event: AudioSidecarEvent) => void> = [];
  private waiters: Array<{ predicate: (event: AudioSidecarEvent) => boolean; resolve: (event: AudioSidecarEvent) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }> = [];
  private stderr = "";

  constructor(private child: ChildProcessWithoutNullStreams) {
    const stdout = createInterface({ input: child.stdout });
    stdout.on("line", (line) => {
      try {
        const event = JSON.parse(line) as AudioSidecarEvent;
        this.events.push(event);
        for (const listener of this.listeners) listener(event);
        this.resolveWaiters(event);
      } catch {
        // dotnet run may print build output before the sidecar starts.
      }
    });

    child.stderr.on("data", (chunk) => {
      this.stderr += String(chunk);
    });

    child.on("exit", (code, signal) => {
      const error = new Error(`Audio sidecar exited with code ${code ?? "null"} signal ${signal ?? "null"}${this.stderr ? `: ${this.stderr.slice(0, 1000)}` : ""}`);
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(error);
      }
    });
  }

  send(command: unknown): void {
    this.child.stdin.write(`${JSON.stringify(command)}\n`);
  }

  onEvent(listener: (event: AudioSidecarEvent) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((item) => item !== listener);
    };
  }

  eventsSnapshot(): AudioSidecarEvent[] {
    return [...this.events];
  }

  async waitFor<T extends AudioSidecarEvent>(predicate: EventPredicate<T>, timeoutMs: number): Promise<T> {
    const existing = this.events.find(predicate);
    if (existing) return existing;

    return new Promise<T>((resolvePromise, rejectPromise) => {
      const waiter = {
        predicate,
        resolve: (event: AudioSidecarEvent) => resolvePromise(event as T),
        reject: rejectPromise,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((item) => item !== waiter);
          rejectPromise(new Error(`Timed out waiting for audio sidecar event after ${timeoutMs} ms`));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  async shutdown(): Promise<void> {
    if (!this.child.killed) {
      try {
        this.send({ cmd: "shutdown" });
      } catch {
      }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
      if (!this.child.killed) this.child.kill();
    }
  }

  private resolveWaiters(event: AudioSidecarEvent): void {
    for (const waiter of this.waiters.slice()) {
      if (!waiter.predicate(event)) continue;
      clearTimeout(waiter.timer);
      this.waiters = this.waiters.filter((item) => item !== waiter);
      waiter.resolve(event);
    }
  }
}

export async function startAudioSidecar(): Promise<AudioSidecarClient> {
  const dotnet = resolveDotnetExe();
  if (!dotnet) {
    throw new SidecarSkipError("The .NET 8 SDK is required. Install it with: winget install Microsoft.DotNet.SDK.8, then reopen PowerShell.");
  }

  const projectPath = resolve(process.cwd(), "sidecars", "win-audio-capture", "win-audio-capture.csproj");
  if (!existsSync(projectPath)) throw new Error(`Audio sidecar project not found: ${projectPath}`);

  const child = spawn(dotnet, ["run", "--project", projectPath, "--no-launch-profile"], {
    cwd: process.cwd(),
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const client = new AudioSidecarClient(child);
  await client.waitFor((event): event is Extract<AudioSidecarEvent, { type: "ready" }> => event.type === "ready", 120000);
  return client;
}

export function resolveDotnetExe(): string | undefined {
  if (process.env.DOTNET_EXE && existsSync(process.env.DOTNET_EXE)) return process.env.DOTNET_EXE;
  const standard = "C:\\Program Files\\dotnet\\dotnet.exe";
  if (existsSync(standard)) return standard;
  return undefined;
}

export function fileExistsWithData(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

export function isChunkEvent(event: AudioSidecarEvent): event is AudioChunkEvent {
  return event.type === "chunk";
}

export function isErrorEvent(event: AudioSidecarEvent): event is Extract<AudioSidecarEvent, { type: "error" }> {
  return event.type === "error";
}

export async function waitForChunkOrError(client: AudioSidecarClient, timeoutMs: number): Promise<AudioChunkEvent> {
  const event = await client.waitFor((item): item is AudioChunkEvent | Extract<AudioSidecarEvent, { type: "error" }> => isChunkEvent(item) || isErrorEvent(item), timeoutMs);
  if (isErrorEvent(event)) throw new Error(event.details ? `${event.message}: ${event.details}` : event.message);
  return event;
}

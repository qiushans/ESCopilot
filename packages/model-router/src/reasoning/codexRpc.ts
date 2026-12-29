import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

export type RpcNotification = { method: string; params?: any };
export interface CodexRpc {
  start(): Promise<{ userAgent?: string }>;
  request<T = any>(method: string, params?: unknown, timeoutMs?: number): Promise<T>;
  onNotification(listener: (event: RpcNotification) => void): () => void;
  onClose(listener: () => void): () => void;
  close(): Promise<void>;
  executable?: string;
}

export class CodexRpcError extends Error {
  constructor(readonly code: number, readonly method: string) { super(`Codex request ${method} failed (code ${code}).`); }
}

export function codexChildEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const allowed = new Set(["PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "HOME", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "CODEX_HOME"]);
  return Object.fromEntries(Object.entries(env).filter(([key]) => allowed.has(key.toUpperCase())));
}

export function resolveCodexExecutable(override = ""): { file: string; args: string[] } {
  const paths = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const candidates: string[] = [];
  if (override.trim()) candidates.push(path.resolve(override.trim()));
  else {
    for (const dir of paths) for (const name of process.platform === "win32" ? ["codex.exe", "codex.cmd"] : ["codex"]) candidates.push(path.join(dir, name));
    if (process.platform === "win32") {
      const root = path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local"), "OpenAI", "Codex", "bin");
      if (existsSync(root)) candidates.push(...readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory())
        .map(d => path.join(root, d.name, "codex.exe")).filter(p => existsSync(p)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs));
    }
  }
  for (const candidate of candidates) {
    if (!existsSync(candidate) || !statSync(candidate).isFile()) continue;
    if (/\.cmd$/i.test(candidate)) {
      const entry = path.join(path.dirname(candidate), "node_modules", "@openai", "codex", "bin", "codex.js");
      const node = paths.map(dir => path.join(dir, "node.exe")).find(p => existsSync(p));
      if (node && existsSync(entry)) return { file: node, args: [entry] };
      continue;
    }
    return { file: candidate, args: [] };
  }
  throw new Error("Codex CLI was not found. Install the official Codex app/CLI or set ESCOPILOT_CODEX_EXECUTABLE to codex.exe.");
}

export class StdioCodexRpc implements CodexRpc {
  executable?: string;
  private child?: ChildProcessWithoutNullStreams;
  private starting?: Promise<{ userAgent?: string }>;
  private nextId = 1;
  private pending = new Map<number, { method: string; resolve: (result: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  private listeners = new Set<(event: RpcNotification) => void>();
  private closeListeners = new Set<() => void>();
  constructor(private override = "") {}
  async start(): Promise<{ userAgent?: string }> {
    if (this.starting) return this.starting;
    this.starting = this.launch();
    try { return await this.starting; } catch (error) { await this.close(); throw error; }
  }
  private async launch(): Promise<{ userAgent?: string }> {
    const command = resolveCodexExecutable(this.override);
    this.executable = command.file;
    const child = spawn(command.file, [...command.args, "app-server", "--listen", "stdio://",
      "-c", 'forced_login_method="chatgpt"', "-c", 'model_provider="openai"',
      "-c", 'history.persistence="none"', "-c", 'web_search="disabled"',
      "-c", "features.shell_tool=false", "-c", "features.apply_patch_freeform=false",
      "-c", "features.code_mode=false", "-c", "features.apps=false", "-c", "features.memories=false",
      "-c", "features.multi_agent=false", "-c", "project_doc_max_bytes=0",
      "-c", "analytics.enabled=false", "-c", "otel.log_user_prompt=false",
    ], { cwd: tmpdir(), env: codexChildEnvironment(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    const reader = createInterface({ input: child.stdout });
    reader.on("line", line => {
      if (line.length > 2_000_000) { void this.close(); return; }
      let message: any;
      try { message = JSON.parse(line); } catch { return; }
      if (message.method && message.id !== undefined) {
        // This client never grants tools, commands, file writes, elicitation or token access.
        this.send({ id: message.id, error: { code: -32601, message: "ESCopilot is a text-only client; tool requests are disabled." } });
      } else if (typeof message.id === "number") {
        const waiting = this.pending.get(message.id);
        if (!waiting) return;
        this.pending.delete(message.id); clearTimeout(waiting.timer);
        if (message.error) waiting.reject(new CodexRpcError(Number(message.error.code), waiting.method));
        else waiting.resolve(message.result);
      } else if (typeof message.method === "string") {
        for (const listener of this.listeners) listener(message);
      }
    });
    // Stderr may include private provider payloads. Do not persist or forward it.
    child.stderr.resume();
    child.stdin.on("error", () => this.disconnected(child));
    child.on("error", () => this.disconnected(child));
    child.on("close", () => { reader.close(); this.disconnected(child); });
    const result = await this.request<{ userAgent?: string }>("initialize", {
      clientInfo: { name: "escopilot", title: "ESCopilot", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    }, 15000);
    this.send({ method: "initialized", params: {} });
    return result;
  }
  request<T = any>(method: string, params: unknown = {}, timeoutMs = 12000): Promise<T> {
    if (!this.child || this.child.killed || this.child.exitCode !== null) return Promise.reject(new Error("Codex App Server is not running."));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex ${method} timed out.`)); }, timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      try { this.send({ id, method, params }); } catch { clearTimeout(timer); this.pending.delete(id); reject(new Error("Codex transport disconnected.")); }
    });
  }
  onNotification(listener: (event: RpcNotification) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  onClose(listener: () => void): () => void { this.closeListeners.add(listener); return () => { this.closeListeners.delete(listener); }; }
  async close(): Promise<void> {
    const child = this.child;
    if (!child) { this.starting = undefined; return; }
    this.disconnected(child);
    await new Promise<void>(resolve => {
      if (child.exitCode !== null) { resolve(); return; }
      const kill = setTimeout(() => { child.kill(); }, 750);
      const limit = setTimeout(resolve, 2000);
      child.once("close", () => { clearTimeout(kill); clearTimeout(limit); resolve(); });
      child.stdin.end();
    });
  }
  private send(value: unknown): void { if (this.child?.stdin.writable) this.child.stdin.write(`${JSON.stringify(value)}\n`); else throw new Error("Codex transport disconnected."); }
  private disconnected(child: ChildProcessWithoutNullStreams): void {
    if (this.child !== child) return;
    this.child = undefined; this.starting = undefined;
    for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(new Error("Codex App Server exited. Check the Codex installation and sign-in.")); }
    this.pending.clear();
    for (const listener of this.closeListeners) listener();
  }
}

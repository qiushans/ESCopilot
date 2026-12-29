// Exercise the real renderer + IPC with an isolated, keyless Windows profile.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = mkdtempSync(path.join(os.tmpdir(), "escopilot-empty-meeting-"));
const profile = path.join(root, "profile");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(?:ESCOPILOT_|GROQ_|OPENAI_|HOME_LLAMA_|ONLINE_API_|ELECTRON_|CODEX_|NODE_OPTIONS$)/i.test(key)));
Object.assign(env, { APPDATA: root, ESCOPILOT_ENV_PATH: path.join(root, ".env"),
  ESCOPILOT_REASONING_PROVIDER: "home-qwen-llamacpp", HOME_LLAMA_BASE_URL: "http://127.0.0.1:1/v1" });
writeFileSync(env.ESCOPILOT_ENV_PATH, "GROQ_API_KEY=\nOPENAI_API_KEY=\n");
const child = spawn(path.resolve(process.argv.includes("--from-zip")
  ? "release/portable-zip-test/ESCopilot-portable/ESCopilot.exe"
  : "release/win-unpacked/ESCopilot.exe"),
  ["--remote-debugging-address=127.0.0.1","--remote-debugging-port=0", `--user-data-dir=${profile}`],
  {cwd:root, env, windowsHide:true, stdio:"ignore"});
const closed = once(child, "exit");
let ws;
async function until(fn, label) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error("Packaged app exited before " + label);
    const value = await fn();
    if (value) return value;
    await delay(150);
  }
  throw new Error("Timed out: " + label);
}
try {
  const portFile = path.join(profile, "DevToolsActivePort");
  const port = await until(() => existsSync(portFile) && Number(readFileSync(portFile,"utf8").split("\n")[0]), "debug port");
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())
    .find(t => t.type === "page" && t.url.startsWith("file:")), "renderer");
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await once(ws, "open");
  let nextId = 0;
  async function evaluate(expression) {
    const id = ++nextId;
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => { ws.removeEventListener("message", receive); reject(new Error("Renderer evaluation timed out")); },5000);
      function receive(event) {
        const msg = JSON.parse(event.data);
        if (msg.id !== id) return;
        clearTimeout(timer); ws.removeEventListener("message",receive);
        if (msg.error || msg.result?.exceptionDetails) reject(new Error("Renderer evaluation failed: " + expression + ": " +
          (msg.error?.message ?? msg.result.exceptionDetails.exception?.description?.split("\n")[0] ?? msg.result.exceptionDetails.text)));
        else resolve(msg.result?.result?.value);
      }
      ws.addEventListener("message",receive);
      ws.send(JSON.stringify({id,method:"Runtime.evaluate",params:{expression,returnByValue:true,awaitPromise:true}}));
    });
  }
  const has = s => evaluate(`Boolean(document.body?.innerText.includes(${JSON.stringify(s)}))`);
  const click = label => evaluate(`[...document.querySelectorAll("button")].find(b=>b.textContent.trim()===${JSON.stringify(label)} && !b.disabled)?.click()`);
  await until(() => has("Groq key missing"), "missing key warning");
  await until(() => evaluate("document.querySelector('.start-button')?.disabled === false"), "session ready");
  await click("Start");
  // The compact layout hides the sidebar, so body.innerText omits this status.
  await until(() => evaluate("document.querySelector('.nav-feedback')?.textContent === 'Recording did not start'"), "preflight rejection");
  assert.equal(await has("Groq key missing"), true);
  assert.equal(await evaluate("window.escopilot.getLivePipelineEvents().then(events=>events.some(e=>e.name==='capture.started'))"), false);
  await evaluate("document.querySelector('.meeting-warning-link').click()");
  await until(() => has("Test Groq API"), "provider settings shortcut");
  await evaluate("document.querySelector('button[aria-label=Live]').click(); window.confirm=()=>true");
  await click("End Session");
  await until(() => has("Session ended without a transcript"), "ended empty summary");
  await evaluate("document.querySelector('button[aria-label=Live]').click()");
  await until(() => has("New session"), "ended status in Live");
  await click("New session");
  await until(() => evaluate("document.querySelector('.start-button')?.textContent === 'Start' && document.querySelector('.nav-status strong')?.textContent === 'Active'"), "new active session");
  await evaluate(`(() => {
    const field = document.querySelector('#meeting-guidance-input');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '不是周三，是周四。');
    field.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  await until(() => evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='记录更正' && !b.disabled)"), "correction input enabled");
  await click("记录更正");
  await until(() => has("转写更正：不是周三，是周四。"), "correction appended");
  assert.equal(await evaluate("window.escopilot.listSessions().then(items=>items.some(s=>s.status==='active'))"), true);
  console.log("PASS: correction input appends marked transcript and active session remains usable.");
  console.log("PASS: missing-key hint, Start blocked before recording, provider setup shortcut, empty session ended without summary, next session ready.");
  await evaluate("setTimeout(()=>window.close(), 50); true");
} finally {
  ws?.close();
  if (child.exitCode === null) await Promise.race([closed, delay(1200)]);
  if (child.exitCode === null) {child.kill(); await closed;}
  if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith("escopilot-empty-meeting-"))
    rmSync(root, {recursive:true,force:true,maxRetries:5,retryDelay:250});
}

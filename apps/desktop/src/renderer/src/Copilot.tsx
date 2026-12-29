import { useEffect, useRef, useState } from "react";
import type { CopilotSnapshot, ReasoningAction, ReasoningSettings, SessionRecord } from "@escopilot/shared";
import { friendlyUiError } from "./uiState";

// Keep an unsaved non-secret draft when navigating between settings tabs.
let pendingReasoningDraft: ReasoningSettings | undefined;

export function useCopilot() {
  const [snapshot, setSnapshot] = useState<CopilotSnapshot>();
  useEffect(() => {
    let active = true;
    let received = false;
    const unsubscribe = window.escopilot.onCopilotEvent(value => { received = true; if (active) setSnapshot(value); });
    void window.escopilot.copilotGet().then(value => { if (active && !received) setSnapshot(value); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);
  return snapshot;
}

export function CopilotControls({ snapshot, session, onSession, onNewSession }: {
  snapshot?: CopilotSnapshot; session: SessionRecord | null;
  onSession: (session: SessionRecord) => void; onNewSession: () => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const run = async (action: Exclude<ReasoningAction, "periodic">) => {
    if (working.current || snapshot?.status === "running" || !session) return;
    working.current = true; setBusy(true);
    try { setError(""); await window.escopilot.copilotQuery(action, action === "manual" ? query : undefined); if (action === "manual") setQuery(""); }
    catch { setError("Reasoning unavailable. Check provider setup in Settings."); }
    finally { working.current = false; setBusy(false); }
  };
  const updateSession = async (input: Parameters<typeof window.escopilot.copilotUpdateSession>[0]) => {
    if (working.current) return false;
    working.current = true; setBusy(true);
    try { setError(""); onSession(await window.escopilot.copilotUpdateSession(input)); return true; }
    catch { setError("Session update failed. Your draft has been kept; finish pending capture work and try again."); return false; }
    finally { working.current = false; setBusy(false); }
  };
  const unavailable = busy || snapshot?.status === "running" || !session;
  const provider = snapshot?.provider;
  return <section className="copilot-controls" aria-label="Private reasoning copilot">
    <div className="copilot-controls-row">
      <span className={`copilot-indicator ${provider?.connection === "online" ? "online" : "offline"}`} />
      <strong>Copilot</strong>
      <select aria-label="Reasoning mode" value={snapshot?.settings.mode ?? "auto"} onChange={e => void window.escopilot.copilotSaveSettings({ mode: e.target.value as ReasoningSettings["mode"] }).catch(() => setError("Could not save reasoning mode."))}>
        <option value="auto">AUTO</option><option value="quick">QUICK</option><option value="deep">DEEP</option>
      </select>
      <button disabled={unavailable} onClick={() => void run("next")} title={snapshot?.settings.hotkeys.next}>Next response</button>
      <button className="secondary" disabled={unavailable} onClick={() => void run("deep")} title={snapshot?.settings.hotkeys.deep}>Deep analysis</button>
      <button className="secondary" disabled={unavailable} onClick={() => void run("unanswered")} title={snapshot?.settings.hotkeys.unanswered}>Unanswered</button>
      <span className="copilot-model" title={provider?.fallbackReason}>{provider?.actualModel ?? provider?.selectedModel ?? "Reasoning offline"}{provider?.effort ? ` · ${provider.effort.toUpperCase()}` : ""}{provider?.fallbackReason ? " · fallback" : ""}</span>
      <button className="secondary" onClick={() => void window.escopilot.copilotOverlay().catch(() => setError("Could not open the overlay. Try again."))}>Overlay</button>
      <button className="secondary" onClick={() => { setTitle(session?.title ?? ""); setGoal(session?.meetingGoalZh ?? ""); setNotes(session?.importantContext ?? ""); setEditing(!editing); }}>Meeting details</button>
      <button className="secondary" disabled={busy || !session || session.status === "ended"} onClick={() => void updateSession({ status: session?.status === "paused" ? "active" : "paused" })}>{session?.status === "paused" ? "Resume" : "Pause"}</button>
      <button className="secondary" disabled={busy} onClick={() => void onNewSession().catch(() => setError("Pause capture before creating a new session."))}>New session</button>
    </div>
    <form className="copilot-query" onSubmit={event => { event.preventDefault(); if (query.trim()) void run("manual"); }}>
      <input aria-label="Ask about this meeting" placeholder="What should I say? Check the numbers..." maxLength={1000} value={query} onChange={e => setQuery(e.target.value)} />
      <button disabled={!query.trim() || unavailable}>{busy ? "Working..." : "Ask"}</button>
      <span className="copilot-hint" role="status">{error || (snapshot?.error ? friendlyUiError(snapshot.error, "Reasoning update") : "") || (snapshot?.status === "running" ? "Reasoning..." : snapshot?.status === "pending" ? "New context pending" : "")}</span>
    </form>
    {editing && <div className="copilot-meeting-drawer">
      <label>Meeting name<input value={title} onChange={e => setTitle(e.target.value)} maxLength={160} /></label>
      <label>Goal<textarea value={goal} onChange={e => setGoal(e.target.value)} maxLength={2000} rows={2} /></label>
      <label>Important context<textarea value={notes} onChange={e => setNotes(e.target.value)} maxLength={4000} rows={2} /></label>
      <button disabled={busy || !title.trim()} onClick={() => void updateSession({ title, meetingGoalZh: goal, importantContext: notes }).then(saved => { if (saved) setEditing(false); })}>{busy ? "Saving..." : "Save meeting details"}</button>
      <button className="secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
    </div>}
  </section>;
}

export function CopilotOverlay() {
  const snapshot = useCopilot();
  const [details, setDetails] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  useEffect(() => {
    void window.escopilot.getAudioStatus().then(s => setCapturing(Boolean(s.capturing))).catch(() => setError("Capture status unavailable. Check the main window."));
    return window.escopilot.onAudioEvent((event: any) => { if (event.type === "status") setCapturing(Boolean(event.capturing)); });
  }, []);
  const run = async (action: "next" | "deep" | "manual") => {
    if (working.current || snapshot?.status === "running") return;
    working.current = true; setBusy(true);
    try { setError(""); await window.escopilot.copilotQuery(action, action === "manual" ? query : undefined); setQuery(""); }
    catch { setError("Reasoning unavailable. Select a session/provider in the main window."); }
    finally { working.current = false; setBusy(false); }
  };
  const result = snapshot?.result?.output;
  return <main className="copilot-overlay">
    <header><strong>E&amp;S Copilot</strong><button className="secondary" onClick={() => void window.escopilot.copilotOverlay().catch(() => setError("Could not hide the overlay."))}>Hide</button></header>
    <div className="overlay-state"><span className={`copilot-indicator ${capturing ? "online" : "offline"}`} />{capturing ? "Listening" : "Not capturing"}<span>{snapshot?.status === "running" ? "Reasoning..." : snapshot?.sessionStatus}</span></div>
    <section className="overlay-next"><h2>NEXT</h2><p>{result?.next_reply || "Start a session or add transcript."}</p><small>{result?.why}</small></section>
    <section className={`overlay-watch ${result?.status ?? "normal"}`}><h2>WATCH</h2>{result?.risks.length ? <ul>{result.risks.slice(0, 3).map(r => <li key={r}>{r}</li>)}</ul> : <p>No confirmed risk to flag.</p>}</section>
    <section><h2>OPEN QUESTIONS</h2><ul>{(snapshot?.context?.openQuestions ?? []).slice(-4).map(q => <li key={q}>{q}</li>)}</ul>{!snapshot?.context?.openQuestions.length && <p className="muted">No open questions yet.</p>}</section>
    <div className="overlay-actions"><button disabled={busy || snapshot?.status === "running"} onClick={() => void run("next")}>Next response</button><button className="secondary" disabled={busy || snapshot?.status === "running"} onClick={() => void run("deep")}>Deep analysis</button></div>
    <form onSubmit={e => { e.preventDefault(); if (query.trim()) void run("manual"); }}><input aria-label="Ask copilot" value={query} onChange={e => setQuery(e.target.value)} placeholder="Ask about this meeting" maxLength={1000}/><button disabled={!query.trim() || busy || snapshot?.status === "running"}>{busy ? "Working..." : "Ask"}</button></form>
    <p className="copilot-warning" role="status">{error || (snapshot?.error ? friendlyUiError(snapshot.error, "Reasoning update") : "") || (snapshot?.provider.connection !== "online" ? "Reasoning temporarily unavailable" : "")}</p>
    <footer>{snapshot?.result?.model ?? snapshot?.provider.selectedModel ?? "No reasoning model"} · {snapshot?.result?.effort.toUpperCase() ?? "LOW"}{snapshot?.provider.fallbackReason ? " · fallback" : ""}<button className="secondary" onClick={() => setDetails(!details)}>{details ? "Less" : "Details"}</button></footer>
    {details && <section><h2>Current summary</h2><p>{result?.summary_zh}</p><h2>Facts to verify</h2><ul>{result?.facts_to_verify.map(f => <li key={f}>{f}</li>)}</ul><h2>Amounts / dates</h2><ul>{result?.amounts_dates.map(f => <li key={f}>{f}</li>)}</ul><h2>Commitments</h2><ul>{result?.commitments_detected.map(f => <li key={f}>{f}</li>)}</ul></section>}
  </main>;
}

export function ReasoningSettingsPanel({ snapshot }: { snapshot?: CopilotSnapshot }) {
  const [draft, setDraft] = useState<ReasoningSettings | undefined>(() => pendingReasoningDraft);
  const dirty = useRef(Boolean(pendingReasoningDraft));
  const [hasChanges, setHasChanges] = useState(Boolean(pendingReasoningDraft));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => { if (snapshot?.settings && !dirty.current) setDraft(snapshot.settings); }, [JSON.stringify(snapshot?.settings)]);
  if (!draft || !snapshot) return null;
  const editDraft = (value: ReasoningSettings) => { dirty.current = true; pendingReasoningDraft = value; setHasChanges(true); setDraft(value); };
  const save = async () => { if (busy) return; try { setBusy("save"); const value = await window.escopilot.copilotSaveSettings(draft); dirty.current = false; pendingReasoningDraft = undefined; setHasChanges(false); setDraft(value.settings); setMessage("Reasoning settings saved."); } catch { setMessage("Settings not saved. Your draft has been kept; check the executable path, model and unique hotkeys."); } finally { setBusy(""); } };
  const test = async () => { if (busy) return; try { setBusy("test"); const status = await window.escopilot.copilotTest(); setMessage(status.provider.connection === "online" ? "Reasoning connection OK." : "Reasoning offline. See Codex diagnostics below."); } catch { setMessage("Reasoning test failed. See Codex diagnostics below."); } finally { setBusy(""); } };
  const login = async () => { if (busy) return; try { setBusy("login"); const value = await window.escopilot.copilotSetup(); setMessage(value.provider.connection === "online" ? "ChatGPT subscription connected." : "Complete ChatGPT sign-in in your browser, then test the connection."); } catch { setMessage("Could not start ChatGPT sign-in. Check the Codex executable path."); } finally { setBusy(""); } };
  return <section className="reasoning-settings">
    <h2>Codex App Server</h2>
    <p className="panel-subtitle">ChatGPT subscription · {snapshot.provider.planType ?? "Not connected"} · {snapshot.provider.connection}</p>
    <fieldset disabled={Boolean(busy)} className="reasoning-settings-fields">
      <label>New-session provider<select value={draft.provider} onChange={e => editDraft({ ...draft, provider: e.target.value as ReasoningSettings["provider"] })}><option value="codex-app-server">Codex App Server / ChatGPT</option><option value="home-qwen-llamacpp">Home Qwen</option></select></label>
      <label>Preferred model<input value={draft.preferredModel} onChange={e => editDraft({ ...draft, preferredModel: e.target.value })} list="codex-models" /><datalist id="codex-models">{snapshot.provider.models.map(m => <option key={m.id} value={m.id} />)}</datalist></label>
      <label>Default reasoning effort<select value={draft.effort} onChange={e => editDraft({ ...draft, effort: e.target.value as ReasoningSettings["effort"] })}><option value="medium">Medium</option><option value="low">Low</option><option value="ultra">Ultra</option></select></label>
      <label>Speed<select value={draft.serviceTier ?? "default"} onChange={e => editDraft({ ...draft, serviceTier: e.target.value as "default" | "priority" })}><option value="default">Default</option><option value="priority">Fast (uses more quota)</option></select></label>
      <label>Coaching frequency<select value={draft.intensity} onChange={e => editDraft({ ...draft, intensity: e.target.value as ReasoningSettings["intensity"] })}><option value="minimal">Minimal (manual only)</option><option value="normal">Normal</option><option value="active">Active</option></select></label>
      <details className="settings-group"><summary>Executable, fallback models & hotkeys</summary><div className="reasoning-settings-fields">
        <label>Codex executable (optional)<input value={draft.codexExecutable ?? ""} onChange={e => editDraft({ ...draft, codexExecutable: e.target.value })} placeholder="Auto-detect official Codex installation" /></label>
        <label>Fallback models<input value={draft.fallbackModels.join(", ")} onChange={e => editDraft({ ...draft, fallbackModels: e.target.value.split(",").map(s => s.trim()).filter(Boolean) })} /></label>
        {Object.entries(draft.hotkeys).map(([action, value]) => <label key={action}>{action} hotkey<input value={value} onChange={e => editDraft({ ...draft, hotkeys: { ...draft.hotkeys, [action]: e.target.value } })} /></label>)}
      </div></details>
    </fieldset>
    <div className="overlay-actions">{hasChanges ? <span className="unsaved-badge">Unsaved changes</span> : null}<button disabled={Boolean(busy) || !hasChanges} onClick={() => void save()}>{busy === "save" ? "Saving..." : "Save reasoning settings"}</button><button disabled={Boolean(busy) || hasChanges} title={hasChanges ? "Save reasoning settings before testing" : undefined} onClick={() => void test()}>{busy === "test" ? "Checking..." : "Test Reasoning Connection"}</button><button className="secondary" disabled={Boolean(busy) || hasChanges} onClick={() => void login()}>{busy === "login" ? "Connecting..." : "Sign in with ChatGPT"}</button><button className="secondary" onClick={() => void navigator.clipboard.writeText(JSON.stringify(snapshot.provider, null, 2)).then(() => setMessage("Reasoning diagnostics copied."), () => setMessage("Could not copy diagnostics."))}>Copy reasoning diagnostics</button></div>
    <p role="status">{message || (snapshot.provider.lastError ? "Connection needs attention. See Codex diagnostics below." : snapshot.provider.connection)}</p>
    {snapshot.hotkeyErrors.map(error => <p className="copilot-warning" key={error}>{error}</p>)}
    <details><summary>Codex diagnostics / usage</summary><dl><dt>Transport</dt><dd>{snapshot.provider.baseUrl}</dd><dt>Executable</dt><dd>{snapshot.provider.executable ?? "Auto-detect"}</dd><dt>Version</dt><dd>{snapshot.provider.version ?? "Not connected"}</dd><dt>Authentication</dt><dd>{snapshot.provider.authMode ?? "Unknown"} / {snapshot.provider.planType ?? "Unknown plan"}</dd><dt>Selected model</dt><dd>{snapshot.provider.selectedModel ?? "None discovered"}</dd><dt>Actual model</dt><dd>{snapshot.provider.actualModel ?? "No successful response"}</dd><dt>Effort / latency</dt><dd>{snapshot.provider.effort ?? "Not measured"} / {snapshot.provider.latencyMs ?? "not measured"} ms</dd><dt>Queue</dt><dd>{snapshot.provider.queuedRequests ?? 0}</dd><dt>Fallback reason</dt><dd>{snapshot.provider.fallbackReason ?? "None"}</dd><dt>Preflight</dt><dd>ASR configured: {String(snapshot.preflight.asr)} · Audio devices: {String(snapshot.preflight.audio)} · Reasoning: {String(snapshot.preflight.reasoning)}</dd></dl><pre>{JSON.stringify({ models: snapshot.provider.models, quota: snapshot.provider.quota, lastError: snapshot.provider.lastError }, null, 2)}</pre></details>
  </section>;
}

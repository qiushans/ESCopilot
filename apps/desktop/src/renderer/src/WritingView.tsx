import { useEffect, useRef, useState } from "react";
import { Clipboard, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import type { LLMProviderId, ModelTaskResponse, ReplyOption } from "@escopilot/shared";

type Props = { active: boolean; sessionId?: string; provider: LLMProviderId };
type SuggestionResult = { advice: string; options: ReplyOption[]; providerId?: LLMProviderId; resultSource?: ModelTaskResponse["resultSource"]; draft: string; sessionId: string; selectedProvider: LLMProviderId };

const providerName: Record<LLMProviderId, string> = {
  auto: "自动选择（依照当前会话）",
  "home-qwen-llamacpp": "Home Qwen",
  "codex-app-server": "Codex App Server",
  omniroute: "OmniRoute",
  "online-api": "在线模型",
  "mock-llm": "模拟模型",
};

export function WritingView({ active, sessionId, provider }: Props) {
  const [draft, setDraft] = useState("");
  const [automatic, setAutomatic] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SuggestionResult>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(0);
  const live = useRef({ draft, sessionId, provider, active });
  live.current = { draft, sessionId, provider, active };
  const inFlight = useRef(false);
  const lastAttempt = useRef("");

  async function requestSuggestions(force = false) {
    const current = live.current;
    const text = current.draft.trim();
    if (!current.sessionId || text.length < 4 || inFlight.current) return;
    const key = JSON.stringify([current.sessionId, current.provider, text]);
    if (!force && lastAttempt.current === key) return;
    lastAttempt.current = key;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response: ModelTaskResponse = await window.escopilot.suggestWriting({ sessionId: current.sessionId, text, provider: current.provider });
      const latest = live.current;
      if (latest.sessionId !== current.sessionId || latest.provider !== current.provider || latest.draft.trim() !== text) return;
      const options = response.reply_options.filter(option => option.english.trim()).slice(0, 3);
      if (response.resultSource === "fallback" || !options.length) {
        setError("建议暂时不可用。请检查模型连接后重试；草稿不会丢失。");
        return;
      }
      setResult({ advice: response.summary_zh.trim(), options, providerId: response.providerId, resultSource: response.resultSource, draft: text, sessionId: current.sessionId, selectedProvider: current.provider });
      setSelected(0);
    } catch (reason) {
      const latest = live.current;
      if (latest.sessionId !== current.sessionId || latest.provider !== current.provider || latest.draft.trim() !== text) return;
      const message = String(reason);
      setError(message.includes("Confirm Codex reasoning") ? "当前为敏感会议模式。请先在 Copilot 中确认使用云端推理，或选择私人模型。" : message.includes("unavailable for sensitive sessions") ? "敏感会议模式不允许使用此在线模型，请选择私人模型。" : "建议暂时不可用。请检查模型连接后重试；草稿不会丢失。");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!active || !automatic || busy || !sessionId || draft.trim().length < 4) return;
    const timer = window.setTimeout(() => void requestSuggestions(), 2000);
    return () => window.clearTimeout(timer);
  }, [active, automatic, busy, draft, sessionId, provider]);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("已复制到剪贴板。");
    } catch {
      setNotice("复制失败，请手动选择文字复制。");
    }
  }

  const stale = Boolean(result && (result.draft !== draft.trim() || result.sessionId !== sessionId || result.selectedProvider !== provider));
  const option = result?.options[selected];
  return (
    <section className="writing-view" aria-label="写作建议">
      <header className="writing-header">
        <div><h1>写作助手</h1><p>边写边整理表达，保留你的意思。</p></div>
        <label className="writing-auto"><input type="checkbox" checked={automatic} onChange={event => setAutomatic(event.target.checked)} /> 自动建议</label>
      </header>
      <div className="writing-privacy">草稿不会保存到会议记录或磁盘。{automatic ? "暂停输入后会发送给" : "点击生成建议时会发送给"}{providerName[provider]}；自动选择可能使用云端模型。请勿输入不愿发送给该服务的内容。</div>
      <div className="writing-grid">
        <section className="writing-editor" aria-labelledby="writing-draft-title">
          <div className="writing-section-head"><div><h2 id="writing-draft-title">你的草稿</h2><p>中文或英文均可</p></div><span>{draft.length} / 8000</span></div>
          <textarea aria-label="写作草稿" value={draft} maxLength={8000} onChange={event => setDraft(event.target.value)} placeholder="在这里输入你想表达的内容……" />
          <div className="writing-actions"><span>仅在当前窗口中保留，关闭应用后会丢失。</span><div><button type="button" disabled={!draft} onClick={() => { if (window.confirm("清空当前草稿？此操作无法撤销。")) { setDraft(""); setResult(undefined); setError(""); lastAttempt.current = ""; } }} title="清空草稿"><Trash2 size={14} /> 清空</button><button type="button" disabled={!draft.trim()} onClick={() => void copy(draft)}><Clipboard size={14} /> 复制草稿</button></div></div>
        </section>
        <section className="writing-suggestions" aria-labelledby="writing-suggestions-title">
          <div className="writing-section-head"><div><h2 id="writing-suggestions-title">建议表达</h2><p>{busy ? "正在生成建议…" : result ? `${result.providerId ? providerName[result.providerId] : "模型"}${result.resultSource === "mock" ? " · 模拟结果" : result.resultSource === "provider_partial" ? " · 部分结果" : ""}${stale ? " · 基于之前的草稿" : ""}` : "保持原意，提供不同表达方式"}</p></div><button type="button" className="primary" disabled={!sessionId || draft.trim().length < 4 || busy} onClick={() => void requestSuggestions(true)}><RefreshCw size={14} /> {result ? "重新生成" : "生成建议"}</button></div>
          {error && <div className="writing-message warning" role="alert">{error}</div>}
          {notice && <div className="writing-message" role="status">{notice}</div>}
          {!result ? <div className="writing-empty"><Sparkles size={22} /><strong>建议会出现在这里</strong><span>输入至少 4 个字符后，暂停片刻即可获得建议。</span></div> : <>
            {result.advice && <p className="writing-advice"><strong>修改建议</strong> {result.advice}</p>}
            <div className="writing-tabs" role="tablist" aria-label="建议版本">{result.options.map((item, index) => <button key={index} type="button" role="tab" aria-selected={selected === index} className={selected === index ? "active" : ""} onClick={() => setSelected(index)}>{item.label_zh || `版本 ${index + 1}`}</button>)}</div>
            {option && <div className="writing-result"><div className="writing-result-text">{option.english}</div><div className="writing-result-actions"><button type="button" onClick={() => void copy(option.english)}><Clipboard size={14} /> 复制建议</button><button type="button" className="primary" onClick={() => { setDraft(option.english); setNotice("已替换草稿。"); }}>使用此版本</button></div></div>}
          </>}
        </section>
      </div>
    </section>
  );
}

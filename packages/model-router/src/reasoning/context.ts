import type { CopilotResult, ESCopilotMode, MeetingContextState, ReasoningContext, TranscriptSegment } from "@escopilot/shared";

const unique = (values: string[]) => [...new Set(values.map(v => v.trim()).filter(Boolean))];
export function meaningfulSpeech(text: string): boolean {
  const cleaned = text.trim().replace(/[.!?。！？，,]/g, "").toLowerCase();
  if (!cleaned || /^(thank you|thanks|okay|ok|um|uh|hmm|yes|no|you|谢谢|好的|嗯|music|silence|subscribe)$/.test(cleaned)) return false;
  return cleaned.split(/\s+/).length >= 4 || /\d/.test(cleaned) || /[?？]/.test(text) || (cleaned.match(/[\u3400-\u9fff]/g)?.length ?? 0) >= 6;
}
export function highValueTrigger(text: string): boolean {
  return /\b(price|cost|compensation|refund|contract|terminat\w*|legal|insur\w*|tax|account\w*|chargeback|deadline|promise|commit\w*|disagree|payment|GST|quote|approval|approved|complaint|negotia\w*)\b|[$¥￥£€]\s*\d|\b\d[\d,.]*\s*(RMB|AUD|USD)\b|赔偿|合同|承诺|截止|解雇|争议|费用/i.test(text);
}

export class MeetingContextManager {
  readonly state: MeetingContextState;
  private recent: TranscriptSegment[] = [];
  constructor(sessionId: string, initial?: MeetingContextState) {
    this.state = initial ? structuredClone(initial) : {
      sessionId, goal: "", notes: "", rollingSummary: "", facts: [], openQuestions: [],
      confirmedFacts: [], disputedFacts: [], commitments: [], decisions: [], nextActions: [],
      lastCompressedAt: 0, processedIds: [],
    };
  }
  ingest(segments: TranscriptSegment[]): TranscriptSegment[] {
    const known = new Set(this.state.processedIds);
    const added: TranscriptSegment[] = [];
    for (const segment of segments) {
      if (segment.sessionId !== this.state.sessionId || !segment.text.trim()) continue;
      if (!this.recent.some(s => s.id === segment.id)) this.recent.push(segment);
      if (known.has(segment.id)) continue;
      known.add(segment.id);
      this.state.processedIds.push(segment.id);
      const text = segment.text.trim();
      if (meaningfulSpeech(text)) added.push(segment);
      const facts: Array<["amount_date" | "commitment" | "question" | "entity", RegExp]> = [
        ["amount_date", /\d|\b(tomorrow|monday|tuesday|wednesday|thursday|friday|deadline|next week)\b/i],
        ["commitment", /\b(will|promise|agree|commit|approved|approval|must|shall)\b|承诺|同意|决定/i],
        ["question", /[?？]|\b(could you|can you|please confirm|whether|when will)\b/i],
        ["entity", /\b[A-Z][\w-]+(?:\s+[A-Z][\w-]+)+\b/],
      ];
      for (const [kind, pattern] of facts) {
        if (!pattern.test(text)) continue;
        this.state.facts.push({ id: `${segment.id}:${kind}`, segmentId: segment.id, kind, text, createdAt: segment.createdAt });
        if (kind === "question") this.state.openQuestions = unique([...this.state.openQuestions, text]);
      }
    }
    this.recent.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const latest = Date.parse(this.recent.at(-1)?.createdAt ?? "") || Date.now();
    this.recent = this.recent.filter(s => (Date.parse(s.createdAt) || latest) >= latest - 300000).slice(-200);
    return added;
  }
  apply(result: CopilotResult, now = Date.now()): void {
    this.state.rollingSummary = result.summary_zh;
    const answered = new Set(result.answered_questions);
    this.state.openQuestions = unique([...this.state.openQuestions.filter(q => !answered.has(q)), ...result.unanswered]);
    this.state.confirmedFacts = unique([...this.state.confirmedFacts, ...result.confirmed_facts]);
    this.state.disputedFacts = unique([...this.state.disputedFacts, ...result.disputed_facts]);
    this.state.commitments = unique([...this.state.commitments, ...result.commitments_detected]);
    this.state.decisions = unique([...this.state.decisions, ...result.decisions]);
    this.state.nextActions = unique([...this.state.nextActions, ...result.next_actions]);
    this.state.lastResult = result;
    this.state.lastCompressedAt = now;
  }
  snapshot(mode: ESCopilotMode, deep = false): ReasoningContext {
    const latest = Date.parse(this.recent.at(-1)?.createdAt ?? "") || Date.now();
    const windowMs = deep ? 300000 : 120000;
    let remaining = deep ? 12000 : 6000;
    const selected: TranscriptSegment[] = [];
    for (const segment of [...this.recent].reverse()) {
      if ((Date.parse(segment.createdAt) || latest) < latest - windowMs) continue;
      if (remaining <= 0) break;
      const text = segment.text.slice(0, remaining);
      selected.unshift({ ...segment, text, zhTranslation: undefined });
      remaining -= text.length;
    }
    // The complete evidence ledger stays encrypted locally. Only a bounded selection
    // accompanies the recent window; durable facts are not deleted by compression.
    const facts = [] as MeetingContextState["facts"];
    let factBudget = deep ? 5000 : 2500;
    for (const fact of [...this.state.facts].reverse()) {
      const text = fact.text.slice(0, 600);
      if (factBudget < text.length) continue;
      if (facts.some(f => f.text === text)) continue;
      facts.unshift({ ...fact, text });
      factBudget -= text.length;
      if (facts.length >= 20) break;
    }
    const tail = (values: string[]) => values.slice(-8).map(v => v.slice(0, 200));
    return {
      sessionId: this.state.sessionId, mode, goal: this.state.goal.slice(0, 1000), notes: this.state.notes.slice(0, 1500),
      rollingSummary: this.state.rollingSummary.slice(0, 1800), recentTranscript: selected, facts,
      openQuestions: tail(this.state.openQuestions), confirmedFacts: tail(this.state.confirmedFacts),
      disputedFacts: tail(this.state.disputedFacts), commitments: tail(this.state.commitments),
      decisions: tail(this.state.decisions), nextActions: tail(this.state.nextActions),
      omittedFactCount: this.state.facts.length - facts.length,
    };
  }
}

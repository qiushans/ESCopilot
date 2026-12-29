import Database from "better-sqlite3";

// Half-cents. A started minute reserves $0.005 (tariff $0.0045/min).
// Do not refund ambiguous errors: an upstream request may already be billable.
const LIMIT = 20_000;
export class AsrBudget {
  private readonly db: Database.Database;
  constructor(file: string) {
    this.db = new Database(file);
    this.db.pragma("synchronous = FULL");
    this.db.exec("CREATE TABLE IF NOT EXISTS openai_asr_budget(month TEXT PRIMARY KEY, units INTEGER NOT NULL CHECK(units BETWEEN 0 AND 20000))");
  }
  used(now = new Date()): number {
    const row = this.db.prepare("SELECT units FROM openai_asr_budget WHERE month=?").get(now.toISOString().slice(0,7)) as { units: number } | undefined;
    return (row?.units ?? 0) / 200;
  }
  reserve(durationMs: number, now = new Date()): void {
    if (!Number.isFinite(durationMs) || durationMs <= 0) throw new Error("Unknown audio duration; upload blocked.");
    const units = Math.ceil(durationMs / 60000);
    const charge = this.db.prepare("INSERT INTO openai_asr_budget(month,units) VALUES (?,?) ON CONFLICT(month) DO UPDATE SET units=units+excluded.units WHERE units+excluded.units<=20000");
    // A network request around midnight UTC may be billed in either month.
    const months = new Set([now, new Date(now.getTime()+60000)].map(d => d.toISOString().slice(0,7)));
    this.db.transaction(() => {
      for (const month of months) if (units > LIMIT || !charge.run(month, units).changes) throw new Error("OpenAI monthly ASR budget reached. Switch to Groq or local ASR.");
    }).immediate();
  }
  close(): void { this.db.close(); }
}

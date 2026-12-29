export function fitPanelSizes(sizes: number[], minimums: number[], available: number): number[] {
  const total = Math.max(minimums.reduce((sum, value) => sum + value, 0), Number.isFinite(available) ? available : 0);
  const weights = minimums.map((minimum, index) => {
    const value = sizes[index];
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : Math.max(1, minimum);
  });
  const result = weights.map(() => 0);
  let remaining = total;
  let active = weights.map((_, index) => index);
  while (active.length) {
    const weight = active.reduce((sum, index) => sum + weights[index]!, 0);
    const constrained = active.filter(index => remaining * weights[index]! / weight < minimums[index]!);
    if (!constrained.length) {
      for (const index of active) result[index] = remaining * weights[index]! / weight;
      break;
    }
    for (const index of constrained) { result[index] = minimums[index]!; remaining -= minimums[index]!; }
    active = active.filter(index => !constrained.includes(index));
  }
  return result;
}

export function isNearScrollBottom(scrollHeight: number, scrollTop: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= 60;
}

export function friendlyUiError(error: unknown, action = "Operation"): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/ESCOPILOT_MEMORY_KEY|decrypt/i.test(message)) return "Cannot decrypt session records. Check the local memory key in Settings.";
  if (/No transcript|needs_transcript|empty transcript/i.test(message)) return "No transcript available. Add transcript before generating a summary.";
  if (/timeout|timed out|AbortError/i.test(message)) return `${action} timed out. Previous results kept; please retry.`;
  if (/access denied|EACCES|EPERM|permission|read.only|ENOSPC/i.test(message)) return `${action} could not access the local folder. Check storage paths in Settings.`;
  if (/already|capture|queue|pending/i.test(message)) return `${action} is unavailable while capture or transcription is still active.`;
  return `${action} failed. Previous data kept. See Settings for diagnostics.`;
}

export function sessionStatusLabel(status: string | undefined, ending = false): string {
  if (ending) return "Ending session";
  if (status === "ended") return "Ended";
  if (status === "paused") return "Paused";
  return status === "active" ? "Active" : "Ready";
}

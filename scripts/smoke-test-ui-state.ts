import assert from "node:assert/strict";
import { fitPanelSizes, friendlyUiError, isNearScrollBottom, sessionStatusLabel } from "../apps/desktop/src/renderer/src/uiState";

for (const available of [900, 1050, 1680]) {
  const widths = fitPanelSizes([480, 660, 360], [280, 340, 240], available);
  assert.ok(Math.abs(widths.reduce((sum, width) => sum + width, 0) - available) < 0.01);
  assert.ok(widths.every((width, index) => width >= [280, 340, 240][index]));
}
const recovered = fitPanelSizes([NaN, -12, Infinity], [280, 340, 240], 1500);
assert.ok(recovered.every(Number.isFinite));
assert.equal(isNearScrollBottom(1000, 740, 250), true);
assert.equal(isNearScrollBottom(1000, 20, 250), false);
assert.equal(sessionStatusLabel("ended"), "Ended");
assert.equal(sessionStatusLabel("active", true), "Ending session");
assert.ok(!friendlyUiError(new Error("Invalid model JSON; ZodError: fixture parser details"), "AI update").includes("ZodError"));
assert.ok(!friendlyUiError(new Error("Invalid model JSON; fixture parser details"), "AI update").includes("Invalid model JSON"));
assert.match(friendlyUiError(new Error("ESCOPILOT_MEMORY_KEY is invalid"), "Export"), /Cannot decrypt/);
assert.match(friendlyUiError(new Error("No transcript available"), "Summary"), /Add transcript/);
console.log("PASS: layout bounds, damaged preferences, scroll follow, ended status and friendly error states.");

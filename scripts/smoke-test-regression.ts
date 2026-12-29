import { spawnSync } from "node:child_process";

const smokes = [
  "smoke:llama",
  "smoke:router:home",
  "smoke:mode:policies",
  "smoke:settings",
  "smoke:readiness",
];

const results = smokes.map((script) => {
  const started = Date.now();
  const command = process.platform === "win32" ? "npx.cmd" : "npx";
  const result = spawnSync(command, ["pnpm@11.25.0", script], { stdio: "pipe", shell: process.platform === "win32", encoding: "utf8" });
  return {
    script,
    exitCode: result.status ?? 1,
    durationMs: Date.now() - started,
    passed: result.status === 0,
    outputTail: `${result.error ? `${result.error.message}\n` : ""}${result.stdout ?? ""}${result.stderr ?? ""}`.split(/\r?\n/).slice(-8).join("\n"),
  };
});

console.log("ESCopilot regression smoke summary");
console.log("| Script | Result | Exit | Duration ms |");
console.log("| --- | --- | ---: | ---: |");
for (const item of results) {
  console.log(`| ${item.script} | ${item.passed ? "PASS" : "FAIL"} | ${item.exitCode} | ${item.durationMs} |`);
}
for (const item of results.filter((result) => !result.passed)) {
  console.log(`\n--- ${item.script} tail ---\n${item.outputTail}`);
}

process.exit(results.some((item) => !item.passed) ? 1 : 0);

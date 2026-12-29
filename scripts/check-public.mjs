// Check the Git index, not just the current working copy. Never print matches.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

// Approved 01B artwork and synthetic meeting captures only.
const assets = new Map([
  ["apps/desktop/build/icon.ico", "511796E384BE35F32DD136C9C40C0E0BCB96E3DCD3790733EF7BD7A37769FE89"],
  ["docs/live.png", "6E8F60533EE42466F324E1EA08A12D940BCE8872BC7087E5EAD566B128A980AC"],
  ["docs/meeting.gif", "51C87F859A890715B0B9519276033D72F233A8F330FAA2DA43A81A19FAE273A0"],
  ["docs/summary.png", "E6E690A455E2A4036C09E3342569DC88A4171A6FC7ED986D3E21140FA37C4D63"],
]);

const allowed = [
  /^(?:\.github\/workflows\/windows\.yml|tsconfig\.json)$/,
  /^(?:\.env\.example|\.gitignore|README\.md|SECURITY\.md|LICENSE(?:\.md)?|pnpm-(?:lock|workspace)\.yaml|tsconfig\.base\.json|package\.json)$/,
  /^(?:apps\/desktop|packages\/[\w-]+)\/(?:package|tsconfig)\.json$/,
  /^apps\/desktop\/(?:electron\.vite\.config\.ts|src\/renderer\/index\.html|src\/[\w./-]+\.(?:tsx?|css))$/,
  /^(?:packages\/[\w-]+\/src\/[\w./-]+\.ts|scripts\/[\w.-]+\.(?:mjs|ts)|tools\/smoke-llama\.ts|docs\/[\w.-]+\.md)$/,
  /^sidecars\/[\w-]+\/(?:README\.md|[\w.-]+\.py|requirements\.txt|Program\.cs|win-audio-capture\.csproj)$/
];
const patterns = {
  credential: /(?:gsk_|sk-(?:proj-)?|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[\w-]{16,}|-----BEGIN [\w ]*PRIVATE KEY-----|Bearer\s+[a-z0-9_.-]{20,}/i,
  url: /https?:\/\/[^/\s"']+:[^/\s"']+@/i,
  network: /\b(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d+\.\d+\b/,
  localProfile: /[a-z]:[\\/]+Users[\\/]+(?![\\/]|(?:ExampleUser|PortableUser)[\\/])/i,
  assignedSecret: /^[ \t]*(?:export\s+)?\w*(?:API_KEY|MEMORY_KEY|PASSWORD|TOKEN|SECRET)[ \t]*=[ \t]*["']?[\w+/=-]{18,}/im
};
let count = 0;
function fail(file, reason) {
  console.error("Blocked:", file, reason);
  process.exitCode = 1;
}
function check(file, data) {
  count++;
  if (assets.has(file)) {
    if (createHash("sha256").update(data).digest("hex").toUpperCase() !== assets.get(file))
      fail(file, "unreviewed binary asset");
    return;
  }
  if (!allowed.some(r => r.test(file))) return fail(file, "unexpected file");
  const text = data.toString("utf8");
  if (text.includes("\0") || text.includes("\uFFFD")) fail(file, "not UTF-8 source");
  for (const [name, re] of Object.entries(patterns)) {
    if (re.test(text)) fail(file, name);
  }
  if (file === ".env.example" && /^\s*[^#\s=]*(?:KEY|TOKEN|PASSWORD|SECRET)\s*=[^\r\n]*\S[^\r\n]*$/im.test(text))
    fail(file, "credential template must be blank");
}
function walk(dir = "") {
  for (const name of readdirSync(dir || ".")) {
    const file = join(dir, name).replaceAll("\\", "/");
    const stat = lstatSync(file);
    if (stat.isSymbolicLink()) fail(file, "link");
    else if (stat.isDirectory()) walk(file);
    else check(file, readFileSync(file));
  }
}
if (existsSync(".git")) {
  const git = (...args) => execFileSync("git", args, {maxBuffer: 16 * 1024 * 1024});
  for (const entry of git("ls-files", "--stage", "-z").toString().split("\0").filter(Boolean)) {
    const match = /^100(?:644|755) ([a-f0-9]+) 0\t(.+)$/.exec(entry);
    if (!match) throw Error("Refusing links, submodules or unresolved files");
    check(match[2], git("cat-file", "blob", match[1]));
  }
} else {
  walk();
}
if (!count) throw Error("No files to check. Stage the source first.");
if (!process.exitCode) console.log("PASS:", count, "source files checked");


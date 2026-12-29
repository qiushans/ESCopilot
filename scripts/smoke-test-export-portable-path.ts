import { resolveRuntimePaths } from "@escopilot/shared";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const userData = "C:\\Users\\PortableUser\\AppData\\Roaming\\ESCopilot";

const defaults = resolveRuntimePaths({
  repoRoot: "Z:\\ExampleProject",
  userDataDir: userData,
  packaged: true,
  env: {},
  pathAvailable: () => true,
});

assert(defaults.storageDir === `${userData}\\storage`, `Expected packaged storage default, got ${defaults.storageDir}`);
assert(defaults.exportDir === `${userData}\\exports`, `Expected packaged export default, got ${defaults.exportDir}`);
assert(defaults.logsDir === `${userData}\\logs`, `Expected packaged logs default, got ${defaults.logsDir}`);
assert(defaults.audioTempDir === `${userData}\\audio-temp`, `Expected packaged audio-temp default, got ${defaults.audioTempDir}`);

const fallback = resolveRuntimePaths({
  repoRoot: "Z:\\ExampleProject",
  userDataDir: userData,
  packaged: true,
  env: {
    ESCOPILOT_STORAGE_DIR: "Z:\\ExampleProject\\storage",
    ESCOPILOT_EXPORT_DIR: "C:\\Users\\ExampleUser\\OneDrive\\exports",
    ESCOPILOT_LOG_DIR: "Z:\\ExampleProject\\storage\\logs",
    ESCOPILOT_AUDIO_TEMP_DIR: "Z:\\ExampleProject\\storage\\audio-temp",
  },
  pathAvailable: (candidate) => !/^Z:\\ExampleProject/i.test(candidate) && !/^C:\\Users\\ExampleUser\\OneDrive/i.test(candidate),
});

assert(fallback.storageDir === `${userData}\\storage`, `Expected storage fallback, got ${fallback.storageDir}`);
assert(fallback.exportDir === `${userData}\\exports`, `Expected export fallback, got ${fallback.exportDir}`);
assert(fallback.logsDir === `${userData}\\logs`, `Expected logs fallback, got ${fallback.logsDir}`);
assert(fallback.audioTempDir === `${userData}\\audio-temp`, `Expected audio fallback, got ${fallback.audioTempDir}`);
assert((fallback.warnings ?? []).length >= 4, "Expected unavailable path warnings");

console.log(JSON.stringify({ defaults, fallback }, null, 2));
console.log("smoke:export:portable-path passed");

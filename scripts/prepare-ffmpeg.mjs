// Public Windows distribution only. Never take a codec from a user's installation.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const version = "45.8.2";
const chromium = "156.0.8078.159";
const electronCommit = "829b69e8cb3579771a0412e5ba35f46aabc55de8";
const ffmpegCommit = "9db86ce5b5b454dfc96c435f9f0723012980c37f";
const patchedTree = "5fc4517b8561107cc732e6ce71a7308e534cf49f";
const codecDigest = "22996d33741bc8eeea2417d739d22b73fe810647303c14b5843196268c8ba4d7";
export const sourceName = "FFmpeg-source-electron-" + version + "-win-x64.zip";
const sha = data => createHash("sha256").update(data).digest("hex");
const check = (ok, what) => { if (!ok) throw Error("FFmpeg distribution check failed: " + what); };

function download(url, dest) {
  execFileSync("curl.exe", ["--proto", "=https", "--proto-redir", "=https", "-fsSL", "--retry", "3",
    "--max-time", "180", "-o", dest, url], { stdio: "inherit" });
  return readFileSync(dest);
}

// Gitiles regenerates PAX timestamps on every download. Pin the sorted file manifest.
function opusDigest(archive, dir) {
  mkdirSync(dir);
  const tar = (...args) => execFileSync("tar.exe", args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  const names = tar("-tf", archive).trim().split(/\r?\n/);
  check(names.every(n => !n.includes("..") && /^[a-zA-Z0-9_.-][a-zA-Z0-9_./+@ -]*$/.test(n)), "Opus paths");
  check(tar("-tvf", archive).trim().split(/\r?\n/).every(line => /^[-d]/.test(line)), "Opus file types");
  tar("-xf", archive, "-C", dir);
  const files = names.filter(n => !n.endsWith("/")).sort();
  return sha(files.map(n => sha(readFileSync(path.join(dir, n))) + "  " + n).join("\n"));
}

function checkout(dir, url, ref, expected) {
  const git = (...args) => execFileSync("git", ["-C", dir, "-c", "core.autocrlf=false", "-c", "credential.helper=", ...args],
    { maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  mkdirSync(dir);
  git("init", "-q");
  git("fetch", "-q", "--no-tags", "--depth=1", url, ref);
  check(git("rev-parse", "FETCH_HEAD^{commit}").toString().trim() === expected, url);
  git("read-tree", expected);
  return git;
}

export function prepareFFmpeg(portable, release) {
  const original = path.join(portable, "ffmpeg.dll");
  check(JSON.parse(readFileSync("apps/desktop/package.json")).devDependencies.electron === version, "Electron version");
  check(sha(readFileSync(original)) === "267cb4e0f138e1461555f44030ee9a175fde05638ed9e106ca912bc3e4de4ad1", "Electron input DLL");
  const temp = mkdtempSync(path.join(tmpdir(), "esc-ff-"));
  const src = path.join(temp, "source");
  const file = name => path.join(src, name);
  try {
    mkdirSync(src);
    const zip = path.join(temp, "codec.zip");
    const asset = download("https://github.com/electron/electron/releases/download/v" + version +
      "/ffmpeg-v" + version + "-win32-x64.zip", zip);
    check(sha(asset) === "4b751554d9d914290c8292622df5997cfa8fd5055b63d1704b601bcf051418f1", "official codec archive");
    execFileSync("tar.exe", ["-xf", zip, "-C", temp, "ffmpeg.dll"]);
    const codec = path.join(temp, "ffmpeg.dll");
    check(sha(readFileSync(codec)) === codecDigest, "non-proprietary DLL");

    const electron = checkout(path.join(temp, "electron"), "https://github.com/electron/electron.git", "refs/tags/v" + version, electronCommit);
    const ff = checkout(path.join(temp, "ffmpeg"), "https://chromium.googlesource.com/chromium/third_party/ffmpeg.git", ffmpegCommit, ffmpegCommit);
    const deps = download("https://raw.githubusercontent.com/chromium/chromium/" + chromium + "/DEPS", file("Chromium-DEPS"));
    check(sha(deps) === "f07972707043c6fcb78a924ae1bc71ce6ee058c946454019e7fe819066aee342" &&
      deps.includes(ffmpegCommit) && electron("show", ":DEPS").includes(chromium), "DEPS chain");
    const patches = electron("show", ":patches/ffmpeg/.patches").toString().trim().split(/\r?\n/);
    for (const name of patches) {
      const patch = path.join(temp, "next.patch");
      writeFileSync(patch, electron("show", ":patches/ffmpeg/" + name));
      ff("apply", "--cached", "--whitespace=nowarn", patch);
    }
    check(ff("write-tree").toString().trim() === patchedTree, "patched FFmpeg tree");
    const config = ff("show", ":chromium/config/Chromium/win/x64/config.h").toString();
    for (const flag of ["GPL", "NONFREE", "VERSION3"]) check(config.includes("#define CONFIG_" + flag + " 0"), flag);
    ff("archive", "--format=tar", "--prefix=ffmpeg/", "--output=" + file("ffmpeg.tar"), patchedTree);
    writeFileSync(file("changes.diff"), ff("diff", "--cached", "--binary", ffmpegCommit));
    for (const name of ["COPYING.LGPLv2.1", "CREDITS.chromium"]) writeFileSync(file(name), ff("show", ":" + name));
    electron("archive", "--format=tar", "--prefix=electron/", "--output=" + file("electron-build.tar"),
      electronCommit, "LICENSE", "DEPS", "BUILD.gn", "build/args", "patches/ffmpeg", "patches/config.json",
      "docs/development/build-instructions-gn.md", "docs/development/build-instructions-windows.md", "script/verify-ffmpeg.py");
    download("https://chromium.googlesource.com/chromium/src/+archive/refs/tags/" + chromium + "/third_party/opus.tar.gz", file("opus.tar.gz"));
    check(opusDigest(file("opus.tar.gz"), path.join(temp, "opus")) ===
      "f170aee222df3cb2bc88ad797937f710488d0edb64e7226a74c2f878ea428bbf", "Chromium Opus source");
    copyFileSync("docs/FFMPEG.md", file("README.md"));
    copyFileSync("scripts/prepare-ffmpeg.mjs", file("prepare-ffmpeg.mjs"));
    const sums = readdirSync(src).map(name => sha(readFileSync(file(name))) + "  " + name);
    writeFileSync(file("SHA256SUMS.txt"), sums.join("\n") + "\n");
    const bundle = path.join(temp, sourceName);
    execFileSync("tar.exe", ["-a", "-cf", bundle, "-C", src, ...readdirSync(src)]);
    for (const name of readdirSync(src)) {
      const bytes = execFileSync("tar.exe", ["-xOf", bundle, name], { maxBuffer: 256 * 1024 * 1024 });
      check(sha(bytes) === sha(readFileSync(file(name))), name);
    }
    copyFileSync(bundle, path.join(release, sourceName));
    copyFileSync(bundle, path.join(portable, "resources", sourceName));
    copyFileSync(file("COPYING.LGPLv2.1"), path.join(portable, "resources", "FFmpeg-LGPL-2.1.txt"));
    copyFileSync("docs/FFMPEG.md", path.join(portable, "FFMPEG.md"));
    copyFileSync(codec, original);
    console.log("Verified non-proprietary FFmpeg and corresponding source:", codecDigest, patchedTree);
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

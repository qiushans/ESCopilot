import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = file => readFileSync(file, "utf8").replace(/^\uFEFF/, "").trim();

export default function afterPack({ appOutDir }) {
  const resources = join(appOutDir, "resources");
  const notices = [
    "E&S Copilot | Third-party software",
    "PolyForm Noncommercial covers our code, not these components. Their original terms apply.",
    "Electron: LICENSE.electron.txt. Chromium and bundled libraries: LICENSES.chromium.html.",
    "Includes FFmpeg (LGPL 2.1 or later), a separate replaceable ffmpeg.dll. See https://ffmpeg.org/.",
    "SQLite core: public domain (https://sqlite.org/copyright.html)."
  ];
  function collect(dir, name) {
    const files = readdirSync(dir).filter(f => /^(?:licen[sc]e|(?:third-party-)?notices?)(?:\.(?:md|txt))?$/i.test(f));
    if (!files.some(f => /^licen/i.test(f))) throw Error("Missing license for " + name);
    notices.push("=== " + name + " ===");
    for (const file of files.sort()) notices.push(read(join(dir, file)));
  }

  // Use the assembled app, not the build tool dependency tree.
  function packages(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const folder = join(dir, entry.name);
      if (entry.name.startsWith("@")) {
        packages(folder);
        continue;
      }
      const pkg = JSON.parse(read(join(folder, "package.json")));
      if (!pkg.name.startsWith("@escopilot/")) collect(folder, pkg.name + " " + pkg.version + " (" + pkg.license + ")");
      if (existsSync(join(folder, "node_modules"))) packages(join(folder, "node_modules"));
    }
  }
  packages(join(resources, "app", "node_modules"));

  const project = resolve(root, "sidecars/win-audio-capture/obj/project.assets.json");
  if (existsSync(join(resources, "sidecars/win-audio-capture/win-audio-capture.exe"))) {
    const assets = JSON.parse(read(project));
    const versions = new Set(Object.keys(assets.libraries));
    for (const fw of Object.values(assets.project.frameworks)) {
      for (const dep of fw.downloadDependencies ?? []) {
        if (/^Microsoft\.(NETCore|WindowsDesktop)\.App\.Runtime\.win-x64$/i.test(dep.name))
          versions.add(dep.name + "/" + dep.version.match(/\d+\.\d+\.\d+/)[0]);
      }
    }
    if (![...versions].some(v => /^Microsoft\.NETCore\.App\.Runtime\./i.test(v))) throw Error("Missing .NET runtime license input");
    const audio = [...versions].filter(n => n.startsWith("NAudio"));
    for (const item of versions) {
      if (item.startsWith("Microsoft.NET.ILLink.Tasks/") || item.startsWith("NAudio.")) continue;
      const folder = Object.keys(assets.packageFolders).map(d => join(d, item.toLowerCase())).find(existsSync);
      if (!folder) throw Error("Missing NuGet package: " + item);
      collect(folder, item.startsWith("NAudio/") ? audio.join(", ") + " (MIT, Copyright Mark Heath 2023)" : item);
    }
  }
  writeFileSync(join(resources, "THIRD-PARTY-NOTICES.txt"), notices.join("\n\n") + "\n");
}

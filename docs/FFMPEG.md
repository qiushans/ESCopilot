# FFmpeg in E&S Copilot 0.1.0 for Windows x64

The public portable build uses FFmpeg under the GNU LGPL version 2.1 or
later. FFmpeg and the other third-party libraries are NOT subject to the
application's noncommercial restriction. You may modify the library for your
own use and reverse engineer the application for debugging such modifications.
With the app closed, replace ffmpeg.dll next to ESCopilot.exe with a compatible
Windows x64 build. The application does not enforce a runtime DLL hash.

The full license is in resources/FFmpeg-LGPL-2.1.txt. Corresponding library
source is included in resources/FFmpeg-source-electron-45.8.2-win-x64.zip
and as a separate file on the [same release](https://github.com/qiushans/ESCopilot/releases/tag/v0.1.0).
Keep the source, license, credits, notices and this file with any redistributed copy.

## Provenance

We use the unmodified DLL from Electron's separate non-proprietary
[FFmpeg archive](https://github.com/electron/electron/releases/download/v45.8.2/ffmpeg-v45.8.2-win32-x64.zip),
not the default Chrome-branded DLL and not a vanilla ffmpeg.org tarball.
No further library changes or binary recompilation by Emily&Steve.

- Official archive SHA-256: 4b751554d9d914290c8292622df5997cfa8fd5055b63d1704b601bcf051418f1
- ffmpeg.dll SHA-256: 22996d33741bc8eeea2417d739d22b73fe810647303c14b5843196268c8ba4d7
- [Electron v45.8.2](https://github.com/electron/electron/tree/v45.8.2): 829b69e8cb3579771a0412e5ba35f46aabc55de8
- [Chromium DEPS](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.159/DEPS): 156.0.8078.159
- [Chromium FFmpeg fork](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/9db86ce5b5b454dfc96c435f9f0723012980c37f/): 9db86ce5b5b454dfc96c435f9f0723012980c37f
- FFmpeg Git tree after the nine Electron patches: 5fc4517b8561107cc732e6ce71a7308e534cf49f
- Chromium's Opus copy: 55513e81d8f606bd75d0ff773d2144e5f2a732f5 with Chromium changes.

## Source and rebuild

Unzip the source bundle. Extract ffmpeg.tar for the patched FFmpeg source,
headers, configure scripts, GN files and per-platform configurations. See
chromium/config/Chromium/win/x64/config.h for configure flags. The source
contains files for other configurations too; this build has CONFIG_GPL,
CONFIG_NONFREE and CONFIG_VERSION3 off. See COPYING.LGPLv2.1 and
CREDITS.chromium. Extract opus.tar.gz into an opus directory for the linked
Opus sources and src/COPYING. Extract electron-build.tar for the Electron
build definitions, Windows prerequisites, original patches and .patches order.
changes.diff is the cumulative diff against the Chromium FFmpeg revision.
The patches are already applied in ffmpeg.tar. Do not apply twice.

Use a clean Windows x64 build machine with the SDK, Visual Studio components
and depot_tools described in electron/docs/development/build-instructions-windows.md
and build-instructions-gn.md. A network connection and substantial disk space
are needed for the surrounding Chromium toolchain. In a fresh short path,
using cmd.exe with depot_tools on PATH:

```bat
gclient config --name src/electron --unmanaged https://github.com/electron/electron
gclient sync --with_branch_heads --with_tags --revision src/electron@829b69e8cb3579771a0412e5ba35f46aabc55de8
cd src
git -C electron rev-parse HEAD
git -C third_party/ffmpeg write-tree
```

Check the Electron revision and patched FFmpeg tree against the identifiers
above. The Electron sync hooks apply its patches. To use the supplied source
directly, unpack ffmpeg.tar under src/third_party and opus.tar.gz under
src/third_party/opus in this clean synced tree before editing or compiling.
Then from src, use the dedicated FFmpeg target, not the regular Release args:

```bat
gn gen out/ffmpeg --args="import(\"//electron/build/args/ffmpeg.gn\") target_cpu=\"x64\""
ninja -C out/ffmpeg electron_ffmpeg_zip
```

The GN configuration uses is_component_ffmpeg=true, is_component_build=false,
is_official_build=true, ffmpeg_branding="Chromium", proprietary_codecs=false.
Use out/ffmpeg/ffmpeg.dll or extract out/ffmpeg/ffmpeg.zip. Compiler versions
and build metadata can affect output; byte-identical rebuilds are not claimed.

The source preparation script is provided for audit. To regenerate the
distribution from the E&S Copilot repository use pnpm package:win:public.

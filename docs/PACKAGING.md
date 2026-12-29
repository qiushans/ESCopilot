# E&S Copilot · Windows releases

## Local build

Use Windows x64 with Node 24, pnpm 11.25.0 and the .NET 8 SDK. Use a clean
checkout that has never held real credentials, audio or meeting data.

```powershell
node scripts/check-public.mjs
pnpm install --frozen-lockfile
pnpm audit --audit-level=high
pnpm typecheck
pnpm test:offline
pnpm package:win:public
node scripts/smoke-test-portable-zip.mjs --public
pnpm smoke:portable:emergency-export-command
node scripts/smoke-packaged-empty-meeting.mjs --from-zip
```

Use Windows Git, curl.exe and tar.exe with network access to GitHub and
chromium.googlesource.com. The public packaging step checks upstream digests,
replaces the codec in staging only, and embeds the matching [FFmpeg source](FFMPEG.md).
Do not publish the local package:win:zip output or release/win-unpacked.
The public portable archive is
`release/ESCopilot-<version>-win-x64-portable.zip`. Verify it contains
`ESCopilot.exe`, the sidecar under `resources/sidecars/win-audio-capture`,
the license, the emergency command and a blank sample configuration. Never
publish the whole release directory. The ZIP is unsigned. Do not disable OS
security controls. Use `Get-FileHash -Algorithm SHA256` to compare checksums.

SQLite uses the Windows native module bundled with better-sqlite3. Don't run
install-app-deps for this build. If the capture companion is missing, check
`dotnet --version`, then run `pnpm publish:sidecar:win`. Local builds can
continue without it for troubleshooting. CI rejects a failed sidecar build.

## GitHub Actions

1. Upload only this source tree to a new repository, with main as default branch.
   Enable push protection, protect main and restrict creation of v* tags.
2. Pull requests, pushes to main and manually dispatched Windows builds run
   read-only validation. These builds do not upload public binary artifacts.
3. Before a public release, check dependency notices, recording permission UX,
   first launch, offline behaviour and emergency recovery on a clean test PC.
   Update the root and desktop package versions together, and the sidecar version
   if it changed. Commit the reviewed files and review the staged scan.
4. After [distribution review](DISTRIBUTION.md), run the workflow on main
   with the draft option selected. For an existing vX.Y.Z tag push instead,
   set BINARY_DISTRIBUTION_REVIEWED to true before pushing, then unset it.
   The release build
   runs all gates again. A separate job verifies the checksum and creates a
   **draft release**. Review [third-party source and signature requirements](DISTRIBUTION.md)
   before publishing. Check both ZIPs and SHA256SUMS.txt. The source ZIP
   must match the copy inside the portable ZIP. No publish token is needed in the build.
   Do not use real API keys or a production user profile in CI.

## Data recovery

User settings can override the defaults in %APPDATA%\ESCopilot. An explicit
ESCOPILOT_ENV_PATH takes priority over .env in the working folder, beside the
executable, or in the profile. Run the portable command from the original
Windows account. Preserve the whole storage folder including .key, WAL and SHM.
See [SECURITY.md](../SECURITY.md) before migrating.


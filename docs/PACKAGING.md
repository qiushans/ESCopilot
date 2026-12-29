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
pnpm package:win:zip
pnpm smoke:package:zip
pnpm smoke:portable:emergency-export-command
pnpm smoke:package:empty-meeting
```

The unpacked program is in `release/win-unpacked`. The portable archive is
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
4. Only after the [distribution review](DISTRIBUTION.md), set repository
   variable BINARY_DISTRIBUTION_REVIEWED to true and push a matching vX.Y.Z
   tag. Unset the variable when done. The tag build
   runs all gates again. A separate job verifies the checksum and creates a
   **draft release**. Review [third-party source and signature requirements](DISTRIBUTION.md)
   before publishing. No publish token is needed in the build.
   Do not use real API keys or a production user profile in CI.

## Data recovery

User settings can override the defaults in %APPDATA%\ESCopilot. An explicit
ESCOPILOT_ENV_PATH takes priority over .env in the working folder, beside the
executable, or in the profile. Run the portable command from the original
Windows account. Preserve the whole storage folder including .key, WAL and SHM.
See [SECURITY.md](../SECURITY.md) before migrating.


# E&S Copilot distribution review

PolyForm Noncommercial 1.0.0 and the Required Notice apply to the project's
own work. Third-party libraries keep their separate rights and notices.
Never distribute a private workspace, a used installation, or a user profile.

## Windows x64 portable build inventory

The following is a review of the 0.1.0 portable build, not a legal opinion
or a license clearance for every future build. Check again after updates.

| Distributed component | Terms / location |
| --- | --- |
| Electron 45.8.2 | MIT; LICENSE.electron.txt |
| Chromium and its libraries, including FFmpeg | Multiple licenses; LICENSES.chromium.html, including LGPL 2.1 |
| React, React DOM 18.3.1, Scheduler 0.23.2, js-tokens 4.0.0, loose-envify 1.4.0 | MIT |
| better-sqlite3 13.2.0, node-addon-api 8.9.2, Zod 4.6.7 | MIT; [SQLite core](https://sqlite.org/copyright.html) is public domain |
| dotenv 16.6.1 | BSD-2-Clause |
| lucide-react 1.96.0 | ISC and MIT for icons derived from Feather |
| NAudio 2.2.1 and its modules | MIT, Mark Heath |
| Self-contained .NET 8 and Windows Desktop runtime packs, Microsoft and System packages | MIT and additional notices from NuGet |

The Windows afterPack hook assembles resources/THIRD-PARTY-NOTICES.txt
from packaged npm modules and the restored .NET publish inputs. This is
a conservative list: a runtime pack or module may supply only some files.
Keep all three notice files, resources/EandS-LICENSE.txt, and the Required
Notice in the README when redistributing. Run the ZIP smoke test after packaging.

Build-only tools, optional Python services and external providers are not part
of this runtime inventory. Do not bundle their binaries, models, accounts or
credentials. Review those separately if the distribution changes. Review
installer-specific terms separately before releasing an NSIS wrapper.

## Before binary publication

- Keep Electron's ffmpeg.dll replaceable. Do not restrict reverse engineering
  for debugging permitted library modifications. Check the exact Chromium
  and FFmpeg revisions, patches, build configuration and any other source
  obligations against the shipped binaries. Provide corresponding sources
  and build instructions alongside the download as applicable. The notices
  and a generic upstream link alone are not a source bundle. See the
  [FFmpeg distribution checklist](https://ffmpeg.org/legal.html).
- The public ZIP uses the pinned non-proprietary FFmpeg library. Its [source
  and build notes](FFMPEG.md), including the original patch series and Opus,
  must travel with the binary. Recheck revisions, codec and patent questions
  for intended markets after upgrades. Do not attach personal builds.
- Review the artifact contents, notices, signatures, checksum and recovery
  test. A SHA-256 checksum alone does not authenticate a publisher.

## Windows signing

The default CI build is unsigned. For a signed release, use a verified
publisher certificate with a hardware-backed key or managed signing service
on a trusted release runner. Never commit a private key, token or password.
Do not expose signing permissions to pull requests. Verify the publisher's
legal identity with the issuer before applying; a brand name alone is not
a certificate. Do not disable SmartScreen or install a self-signed root.

For a certificate already accessible through the Windows certificate store,
run the following in a Windows SDK developer PowerShell after a clean build.
Set SIGNING_THUMBPRINT to the approved certificate thumbprint and
RFC3161_URL to the issuer's timestamp service. Sign before compression.
See [Microsoft SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool).

```powershell
pnpm package:win:dir
if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
if (!$env:SIGNING_THUMBPRINT -or !$env:RFC3161_URL) { throw "Signing configuration required" }
$dir = "release/win-unpacked"
foreach ($exe in @("$dir/ESCopilot.exe", "$dir/resources/sidecars/win-audio-capture/win-audio-capture.exe")) {
  signtool sign /sha1 $env:SIGNING_THUMBPRINT /fd SHA256 /tr $env:RFC3161_URL /td SHA256 $exe
  if ($LASTEXITCODE -ne 0) { throw "Signing failed" }
  signtool verify /pa /all /v /tw $exe
  if ($LASTEXITCODE -ne 0) { throw "Signature verification failed" }
  $signature = Get-AuthenticodeSignature $exe
  if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate -or
      $signature.SignerCertificate.Thumbprint -ne $env:SIGNING_THUMBPRINT) { throw "Unexpected signer or missing timestamp" }
}
node scripts/package-portable-zip.mjs --public
if ($LASTEXITCODE -ne 0) { throw "Archive creation failed" }
node scripts/smoke-test-portable-zip.mjs --public
```

Verify the extracted files again, sign any separate installer or portable
wrapper, update the release notes and compute fresh hashes. Do not run
package:win:zip again after manual signing: it rebuilds the executables.


# E&S Copilot

**Emily&Steve · Australia** &nbsp; / &nbsp; Windows x64 &nbsp; / &nbsp; English + 中文

[简体中文](docs/README.zh-CN.md) · [Privacy & recovery](SECURITY.md) · [Build a release](docs/PACKAGING.md) · [Noncommercial license](LICENSE)

**[Download for Windows x64](https://github.com/qiushans/ESCopilot/releases/latest)** · Choose the portable ZIP, extract the entire folder and open `ESCopilot.exe`. No Node.js or .NET installation required. Unsigned build. [FFmpeg source and notices](docs/FFMPEG.md).

Follow a conversation in Chinese, check what was actually said, and choose how to reply in English. E&S Copilot is a Windows meeting assistant for in-person discussions and online calls.

![E&S Copilot Live with bilingual transcript, rolling summaries, risk guidance and six reply options](docs/live.png)

*Example: the supplier promises a Friday delivery, but the quote leaves out express shipping. Ask for a total before approving production. Both screenshots use synthetic data in the desktop renderer.*

## During the meeting

- **Listen** to microphone or system audio. Read the original alongside Chinese translations. Chinese speech skips redundant translation.
- **Understand** the discussion with a rolling timeline, risk notes and terms. Add a correction without erasing the original or steer the assistant privately.
- **Respond** with up to six English suggestions. Alt+1 through Alt+6 copy a reply. Nothing is automatically sent.

## After the meeting

Review decisions, owners, deadlines and open questions. Switch languages or export Markdown, HTML, text and timeline CSV. Use the writing workspace to refine a draft.

![Review decisions, tasks and the live summary timeline](docs/summary.png)

## Get started on Windows

1. Download the Windows x64 portable ZIP (not GitHub's source archive) and compare its SHA-256 with the release checksum. Extract to a new folder. Builds are unsigned.
2. Open **ESCopilot.exe**. Use a synthetic manual transcript first. No microphone or provider credentials are required to type a note.
3. In **Settings**, choose your providers. Test their connections before recording. Obtain participants’ consent before capturing or transmitting anything.

| Function | Options | Data sent |
|---|---|---|
| Recognition | Groq Whisper or OpenAI transcription | Selected audio segments |
| Translation and advice | Codex App Server with separate sign-in, or your own compatible inference server | Meeting text, relevant context and instructions |
| Session history | SQLite on your computer | No hosted session database is required |

No credentials, models or subscriptions are included. Providers may charge separately. Local storage does **not** make remote inference private. Machine-generated advice can be wrong. Verify decisions against the transcript.

## Build from source

Windows x64, Node.js 24, pnpm 11.25.0 and .NET 8 SDK for capture. Use a clean checkout and a separate Windows test account when another build is already installed.

```powershell
node scripts/check-public.mjs
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test:offline
pnpm build
pnpm publish:sidecar:win
pnpm dev
```

Use Settings or copy `.env.example` to a **new** `.env`. Do not overwrite an existing key. The template points to loopback; configure a server you control or choose a different provider. Never attach a used installation, profile or raw diagnostic report to a public issue.

## License and commercial enquiries

**Source available, for noncommercial use only.** The [PolyForm Noncommercial License 1.0.0](LICENSE) governs use, modification and redistribution of this project. Commercial use requires separate permission from Emily&Steve. For licensing enquiries, open an issue without private details. Third-party components retain their own licenses.

Required Notice: E&S Copilot by Emily&Steve, Australia.

See [third-party software and distribution notes](docs/DISTRIBUTION.md) for the runtime inventory, license files and release checklist.


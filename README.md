# E&S Copilot

**[简体中文](docs/README.zh-CN.md)** · [First meeting](docs/START.md) · [Privacy & recovery](SECURITY.md) · [License](LICENSE)

Follow an English conversation in Chinese and choose how to reply in English. E&S Copilot is a Windows desktop assistant for in-person meetings and calls, built by **Emily&Steve, Australia**.

**[Download Windows x64 portable ZIP · v0.1.0 · 255 MiB](https://github.com/qiushans/ESCopilot/releases/download/v0.1.0/ESCopilot-0.1.0-win-x64-portable.zip)**

[Latest release](https://github.com/qiushans/ESCopilot/releases/latest) · [SHA-256 checksums](https://github.com/qiushans/ESCopilot/releases/download/v0.1.0/SHA256SUMS.txt) · [FFmpeg source & notices](docs/FFMPEG.md)

Extract the whole folder and open `ESCopilot.exe`. No Node.js or .NET setup for the app. **Unsigned build · Noncommercial use only · Bring your own AI services.**

## Is express delivery included?

A supplier can meet Friday’s launch date, but the quote leaves out express delivery. Watch the conversation unfold, then see what you could ask before approving the order.

![30-second bilingual demo: read the quote, spot the missing fee, choose a reply and review tasks](docs/meeting.gif)

> “Could you confirm the total including express delivery?”

*Simulated conversation in the desktop app. The 30-second tour illustrates the workflow, not processing speed.* [Full Live screen](docs/live.png) · [Meeting review](docs/summary.png)

## Try it without recording

1. Open **Live → Add manual transcript**. Paste the fictional sentence below and select **Add**. You can type without an audio service. A configured AI provider may receive the text automatically.
   > I'll send the proof today. Express delivery is not included in the quote.
2. For translation and suggestions, [connect a reasoning provider](docs/START.md). **Current Meaning** keeps a running history, separate from the translation. **Refresh** updates it on demand.
3. Choose **Generate AI replies**. Press **Alt+1** through **Alt+6** to copy a suggestion. Nothing is sent on your behalf.

For live captions, [set up speech recognition and check your audio](docs/START.md). Chinese speech skips repeat translation. Correct a misheard term or steer the next suggestion without replacing the transcript.

## What did we agree to?

Open **Summary** to check decisions, task owners, deadlines and open questions against the transcript. Switch between Chinese and English, export Markdown, HTML, TXT or timeline CSV, or refine a draft in the writing workspace.

<details>
<summary>View the review screen with sample decisions and tasks</summary>

![Session summary, decisions, tasks, timeline and original transcript](docs/summary.png)

</details>

## Where does meeting data go?

| Action | Destination |
|---|---|
| Transcribe with Groq or OpenAI | The selected service receives audio chunks. |
| Translate, analyse or write | Your configured model service can receive text, context, corrections and drafts. |
| Review or export | History is stored in local SQLite. Exports are readable files, not encrypted backups. |

Get consent before recording or sharing material. Local history does **not** mean offline processing. AI can make mistakes. Check important details against the original. No keys, models or subscriptions are bundled; provider charges may apply. [Storage, deletion risks and recovery](SECURITY.md)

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


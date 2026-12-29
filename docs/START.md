# Your first meeting on Windows

[Home](../README.md) · [中文指南](START.zh-CN.md)

## 1. Open the portable app

Download the [Windows x64 ZIP](https://github.com/qiushans/ESCopilot/releases/download/v0.1.0/ESCopilot-0.1.0-win-x64-portable.zip) and [checksums](https://github.com/qiushans/ESCopilot/releases/download/v0.1.0/SHA256SUMS.txt). In PowerShell, from the download folder, run:

```powershell
Get-FileHash .\ESCopilot-0.1.0-win-x64-portable.zip -Algorithm SHA256
```

Match the hash to the **portable ZIP** line, ignoring case. Stop if it differs. The build is unsigned; a matching hash checks file integrity, not publisher identity. Extract **all** files into a new folder and open `ESCopilot.exe`. Keep the resources folder beside it. The source archives are not the app.

For a first look, use **Live → Add manual transcript → Add** with fictional content. No microphone or speech key is needed. Text can trigger automatic translation if a service is connected.

## 2. Set up text and audio separately

In **Settings → Provider Setup**, choose the functions you need. AI services are not bundled and may charge separately.

| To use | Steps |
|---|---|
| Translation, summaries and replies | With the official Codex executable installed separately, choose **Codex App Server / ChatGPT** under **New-session provider**. Save changed reasoning settings. Use **Sign in with ChatGPT** and **Test Reasoning Connection**. Check **Current session provider** too, or start a new session. |
| Your own inference server instead | Select **Home Qwen**, enter your compatible server URL, model and any required credentials, then **Save Settings**. Check connectivity in **Advanced Diagnostics**. |
| Groq speech recognition | Enter your **Groq API key**, choose **Save Settings**, then **Test Groq API**. Select **Groq turbo** in Live audio details. |
| OpenAI speech recognition instead | Set `OPENAI_API_KEY` in the active local `.env` shown in Settings, restart and select **OpenAI GPT Transcribe**. This is separate from ChatGPT sign-in. |

Try the [sample sentence](../README.md#try-it-without-recording) after connecting. Keep keys out of support messages, recordings and screenshots.

## 3. Check the input

- In **Settings → Audio & Testing**, use **Check audio devices** and **Run readiness check**.
- In **Live → Audio details** (gear), choose **In-person** for the microphone, **Video meeting** for system sound, or **Both** for both inputs. Check the selected boxes, language and **Auto analyze**. One microphone cannot reliably distinguish speakers.
- Get consent before recording or uploading. Press **Start** once. Captions arrive in chunks; translation and analysis can finish separately. **Stop** stops capture. **End Session** also prepares the final review in **Summary**.

## Troubleshooting and privacy

| Symptom | Check |
|---|---|
| No level or text | Check the input, Windows microphone access and device list. If levels move, test the speech service key. |
| Text but no translation or advice | Chinese speech skips translation. For English, check **Translations**, test the current reasoning provider and try **Refresh**. |
| No review yet | Check that the transcript contains speech. After reconnecting, retry generation in **Summary**. |

Cloud speech providers receive audio. A remote reasoning provider can receive text, context, corrections and drafts. Audio uses temporary files; crashes can leave fragments. Recording debug copies is off by default.

History stays on this PC, not inside the ZIP. Only selected fields are encrypted. The default key is tied to this Windows account and machine; keep the key file with its database. Never replace an existing manual memory key. Before moving, export from **Summary** or run `ESCopilot Emergency Export.cmd` on the original PC. Protect readable exports and plaintext `.env` files. [Privacy and recovery](../SECURITY.md)

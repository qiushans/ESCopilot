# Packaged App Test Checklist

Use the unpacked app first:

```text
.\release\win-unpacked\ESCopilot.exe
```

## Startup

- Double-click `ESCopilot.exe`.
- Confirm the app opens without `npx pnpm dev`.
- Open Settings & Diagnostics.
- Confirm config source and data folder are shown.

## Providers

- Click `Check Providers`.
- Confirm `home-qwen-llamacpp` shows ok when Tailscale and llama.cpp are online.
- Click `Test Home Qwen Chat`.
- Confirm result source is Home Qwen/provider, or a clear fallback if Home Qwen is offline.

## Audio Devices

- Click `Check audio devices`.
- Confirm system audio and/or microphone devices are listed.

## System Audio Capture

- Play an English audio/video.
- Start capture with `Video meeting`.
- Confirm system audio meter moves.
- Wait for a chunk to transcribe.
- Confirm transcript appears as REMOTE.

## Analysis

- Confirm Current meaning updates in Chinese.
- Confirm Risk / Context updates.
- Confirm Reply Dock has safe replies and generated replies.

## End Session

- Click `End Session`.
- Confirm Review & Summary opens.
- Confirm summary, action items, follow-up email, and transcript review appear.
- Export the selected session.

## Privacy Checks

- Confirm no raw audio remains unless `Save audio debug` is enabled.
- Copy Diagnostic Summary and confirm it contains no API keys and no transcript text.

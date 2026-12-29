# ESCopilot Windows Audio Capture Sidecar

This is the Windows-only live audio capture sidecar for ESCopilot.

## Requirements

- Windows
- .NET 8 SDK

Install the SDK with:

```powershell
winget install Microsoft.DotNet.SDK.8
```

If `dotnet` is not available until PowerShell is reopened, ESCopilot smoke scripts also try:

```text
C:\Program Files\dotnet\dotnet.exe
```

## Protocol

The sidecar reads JSON lines from stdin and emits JSON lines on stdout.

Commands:

```json
{"cmd":"list-devices"}
{"cmd":"start","sessionId":"session-id","sources":["system"],"chunkSeconds":12,"overlapMs":1000,"sampleRate":16000,"channels":1,"outputDir":"Z:/ExampleProject/storage/audio-temp","vadEnabled":true,"vadRmsThreshold":0.008}
{"cmd":"stop"}
{"cmd":"shutdown"}
```

Events:

```json
{"type":"ready","version":"0.1.0"}
{"type":"device-list","devices":[{"id":"default-loopback","name":"Default System Audio","kind":"system"},{"id":"default-mic","name":"Default Microphone","kind":"mic"}]}
{"type":"level","source":"system","rms":0.025,"peak":0.18}
{"type":"chunk","source":"system","path":"Z:/ExampleProject/storage/audio-temp/session-id/system-000001.wav","startMs":0,"endMs":12000,"durationMs":12000,"rms":0.035}
{"type":"error","message":"Failed to start WASAPI loopback capture","details":"..."}
{"type":"stopped","reason":"user"}
```

## Audio Format

The sidecar requests WAV chunks as 16 kHz mono PCM 16-bit. If Windows Media Foundation cannot resample a device format, it falls back to a valid WAV in the device's native capture format and includes an `actualFormat` field on the chunk event. Groq accepts WAV in either case.

Raw audio is temporary. ESCopilot deletes chunk files after ASR unless `ESCOPILOT_SAVE_AUDIO_DEBUG=true`.

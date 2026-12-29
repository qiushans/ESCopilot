# ESCopilot Local ASR Sidecar

This is a placeholder FastAPI scaffold for the future local Qwen3-ASR runtime.

It does not download or run a model automatically. Until the model/runtime is configured, `/transcribe` returns:

```json
{ "error": "local ASR runtime not configured" }
```

## Run

```powershell
cd .\sidecars\local-asr
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\python server.py
```

Then set:

```text
ESCOPILOT_LOCAL_ASR_ENABLED=true
LOCAL_ASR_BASE_URL=http://127.0.0.1:18765
LOCAL_ASR_MODEL=qwen3-asr-1.7b
LOCAL_ASR_TIMEOUT_MS=60000
```

## Privacy Notes

Local ASR keeps audio on the laptop. Raw audio is still temporary in ESCopilot and should be deleted after transcription unless `ESCOPILOT_SAVE_AUDIO_DEBUG=true`.

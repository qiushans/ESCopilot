from __future__ import annotations

import os
from typing import Annotated

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import JSONResponse

app = FastAPI(title="ESCopilot Local ASR", version="0.1.0")


@app.get("/health")
def health() -> dict[str, object]:
    configured = os.getenv("ESCOPILOT_LOCAL_ASR_RUNTIME_CONFIGURED") == "true"
    return {
        "ok": configured,
        "provider": "local-qwen3-asr",
        "model": os.getenv("LOCAL_ASR_MODEL", "qwen3-asr-1.7b"),
        "configured": configured,
        "message": "configured" if configured else "local ASR runtime not configured",
    }


@app.post("/transcribe")
async def transcribe(
    file: Annotated[UploadFile, File()],
    model: Annotated[str, Form()] = "qwen3-asr-1.7b",
    language: Annotated[str | None, Form()] = None,
    prompt: Annotated[str | None, Form()] = None,
) -> JSONResponse:
    configured = os.getenv("ESCOPILOT_LOCAL_ASR_RUNTIME_CONFIGURED") == "true"
    if not configured:
        await file.close()
        return JSONResponse(status_code=503, content={"error": "local ASR runtime not configured"})

    await file.close()
    return JSONResponse(status_code=501, content={"error": "local ASR model adapter not implemented", "model": model, "language": language})


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=18765)

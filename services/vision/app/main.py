"""Vision service entry point.

Phase 0: only a health check. Phase 1 adds frame quality, dedupe, enhancement,
OCR, object detection and CLIP embeddings behind POST /analyze and POST /embed-text.
"""

from fastapi import FastAPI

app = FastAPI(title="BlindAssist vision service")


@app.get("/health")
def health() -> dict[str, str]:
    """Used by Docker and `make verify` to know the service is up."""
    return {"service": "vision", "status": "ok"}

"""Vision service entry point: POST /analyze, POST /embed-text, GET /health.

The ML models are loaded once when the server starts (not per request), because loading takes
seconds and answering must take milliseconds.
"""

import json
import re
from contextlib import asynccontextmanager
from typing import Annotated

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile

from app.detect import Detector
from app.embed import Embedder
from app.pipeline import Pipeline
from app.schemas import (
    HASH_PATTERN,
    AnalyzeResponse,
    EmbedTextRequest,
    EmbedTextResponse,
)

MAX_IMAGE_BYTES = 10 * 1024 * 1024  # a 640x480 JPEG is ~50 KB; anything this big is a mistake
MAX_RECENT_HASHES = 20  # the caller sends the last K kept frames (K is about 5)


@asynccontextmanager
async def lifespan(app: FastAPI):
    embedder = Embedder()
    app.state.embedder = embedder
    app.state.pipeline = Pipeline(Detector(), embedder)
    yield


app = FastAPI(title="BlindAssist vision service", lifespan=lifespan)


@app.get("/health")
def health() -> dict[str, str]:
    """Used by Docker and `make verify`. Only answers once the models are loaded."""
    return {"service": "vision", "status": "ok"}


def parse_recent_hashes(raw: str) -> list[str]:
    """The multipart form field `recent_hashes` is a JSON list like '["0f3a...", "9c1e..."]'."""
    try:
        hashes = json.loads(raw)
    except json.JSONDecodeError as error:
        raise HTTPException(422, "recent_hashes must be a JSON list of hex strings") from error
    valid = isinstance(hashes, list) and all(
        isinstance(h, str) and re.match(HASH_PATTERN, h) for h in hashes
    )
    if not valid or len(hashes) > MAX_RECENT_HASHES:
        raise HTTPException(422, f"recent_hashes: at most {MAX_RECENT_HASHES} 16-char hex hashes")
    return hashes


@app.post("/analyze", response_model=AnalyzeResponse)
def analyze(
    request: Request,
    image: Annotated[UploadFile, File()],
    recent_hashes: Annotated[str, Form()] = "[]",
) -> AnalyzeResponse:
    """Examine one frame. `recent_hashes` = hashes of the last kept frames (duplicate check)."""
    hashes = parse_recent_hashes(recent_hashes)
    data = image.file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "image too large")
    frame = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(422, "image could not be decoded")
    return request.app.state.pipeline.analyze(frame, hashes)


@app.post("/embed-text", response_model=EmbedTextResponse)
def embed_text(request: Request, body: EmbedTextRequest) -> EmbedTextResponse:
    """Turn a question (English or French) into a 512-number vector to search frames with."""
    return EmbedTextResponse(embedding=request.app.state.embedder.embed_text(body.text))

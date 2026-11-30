"""P1-T07: the exact shape of what the vision service returns and accepts.

Pydantic validates data at the boundary (like Zod does on the JS side), and FastAPI turns these
classes into the API documentation at http://localhost:8100/docs.
"""

from pydantic import BaseModel, Field

HASH_PATTERN = r"^[0-9a-f]{16}$"  # a 64-bit perceptual hash written as hex


class Quality(BaseModel):
    sharpness: float
    brightness: float
    contrast: float
    clipped_dark: float
    clipped_bright: float
    labels: list[str]


class Enhancement(BaseModel):
    recoverable: bool
    applied: list[str]  # e.g. ["gamma", "clahe"]; empty when nothing had to be fixed
    before: dict
    after: dict
    ocr_source: str | None = None  # D-077: "original" or "repaired" = which reading OCR kept


class OcrWord(BaseModel):
    text: str
    confidence: float
    bbox: list[int]  # [x, y, width, height] in pixels of the 640-wide measured frame


class Ocr(BaseModel):
    ran: bool  # False = the text gate decided there was no text, so Tesseract was skipped
    text: str
    mean_confidence: float
    words: list[OcrWord]


class DetectedObject(BaseModel):
    label: str
    confidence: float
    bbox: list[float]  # [x1, y1, x2, y2] as fractions of the image (0-1)


class Hazard(BaseModel):
    """P8-T01: CLIP zero-shot share for one hazard kind (app/hazards.py)."""

    kind: str  # "closed_door", "stairs" or "obstacle"
    score: float  # share 0-1 against the other sentences
    likely: bool  # score >= that kind's threshold


class Timings(BaseModel):
    """Milliseconds per stage. A stage that did not run is simply absent."""

    quality: float | None = None
    enhance: float | None = None
    dedupe: float | None = None
    ocr: float | None = None
    detect: float | None = None
    embed: float | None = None
    hazards: float | None = None
    total: float = 0.0


class AnalyzeResponse(BaseModel):
    keep: bool  # should the caller store this frame?
    drop_reason: str | None  # "unrecoverable", "duplicate" or None when kept
    phash: str
    nearest_distance: int | None  # bits that differ from the closest recent hash; None = no history
    quality: Quality
    enhancement: Enhancement | None  # None when the frame needed no repair
    ocr: Ocr | None  # None when the frame was dropped before OCR
    objects: list[DetectedObject]
    embedding: list[float] | None  # 512 numbers; None when the frame was dropped
    hazards: list[Hazard] | None  # P8-T01; None when the frame was dropped
    timings_ms: Timings


class EmbedTextRequest(BaseModel):
    text: str = Field(min_length=1, max_length=500)


class EmbedTextResponse(BaseModel):
    embedding: list[float]

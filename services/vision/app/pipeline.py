"""P1-T07: the order in which a frame is examined.

Cheap checks come first and can reject the frame, so the expensive models (YOLO, CLIP, OCR)
only run on frames that are worth keeping. This is the "cooling design" of the project.

    quality -> (repair if recoverable) -> perceptual hash -> duplicate? -> OCR + YOLO + CLIP
            (a repaired frame is read by OCR twice, original and repaired; the more confident wins)
            -> hazard scores (P8: reuses the CLIP vector and the YOLO boxes, ~1 ms)
"""

import threading
import time

import numpy as np

from app.dedupe import is_new_scene, nearest_distance, phash
from app.detect import Detector
from app.embed import Embedder
from app.enhance import enhance
from app.hazards import HazardScorer
from app.ocr import read_best, read_text
from app.quality import QualityReport, assess_quality
from app.schemas import AnalyzeResponse


class Stopwatch:
    """Records how many milliseconds each stage took (Phase 9 reports these per stage)."""

    def __init__(self) -> None:
        self.start = self.last = time.perf_counter()
        self.ms: dict[str, float] = {}

    def lap(self, stage: str) -> None:
        now = time.perf_counter()
        self.ms[stage] = round((now - self.last) * 1000, 1)
        self.last = now

    def finish(self) -> dict[str, float]:
        self.ms["total"] = round((time.perf_counter() - self.start) * 1000, 1)
        return self.ms


class Pipeline:
    def __init__(self, detector: Detector, embedder: Embedder) -> None:
        self.detector = detector
        self.embedder = embedder
        self.hazards = HazardScorer(embedder)  # encodes its sentences once, at startup
        # One frame at a time: the models are not built for parallel calls and the CPU is capped.
        self.lock = threading.Lock()

    def analyze(self, image_bgr: np.ndarray, recent_hashes: list[str]) -> AnalyzeResponse:
        with self.lock:
            return self._analyze(image_bgr, recent_hashes)

    def _analyze(self, image_bgr: np.ndarray, recent_hashes: list[str]) -> AnalyzeResponse:
        watch = Stopwatch()
        quality = assess_quality(image_bgr)
        watch.lap("quality")

        # Repair only what can be repaired; give up early on hopeless frames.
        working = image_bgr
        enhancement = None
        if "blurry" in quality.labels or "dark" in quality.labels:
            repaired = enhance(image_bgr, quality)
            enhancement = repaired.to_dict()
            watch.lap("enhance")
            if not repaired.recoverable:
                return self._dropped(
                    "unrecoverable", image_bgr, recent_hashes, quality, enhancement, watch
                )
            working = repaired.image

        # The hash ignores overall brightness, so the original and repaired frame hash the same.
        frame_hash = phash(image_bgr)
        distance = nearest_distance(frame_hash, recent_hashes)
        watch.lap("dedupe")
        if not is_new_scene(frame_hash, recent_hashes):
            return self._dropped("duplicate", image_bgr, recent_hashes, quality, enhancement, watch)

        if enhancement is not None and enhancement["applied"]:
            # A repaired frame: OCR both versions and keep the more confident reading (D-077).
            ocr, enhancement["ocr_source"] = read_best(image_bgr, working)
        else:
            ocr = read_text(working)
        watch.lap("ocr")
        objects = self.detector.detect(working)
        watch.lap("detect")
        embedding = self.embedder.embed_image(working)
        watch.lap("embed")
        hazards = self.hazards.score(embedding, objects)
        watch.lap("hazards")

        return AnalyzeResponse(
            keep=True,
            drop_reason=None,
            phash=frame_hash,
            nearest_distance=distance,
            quality=quality.to_dict(),
            enhancement=enhancement,
            ocr=ocr.to_dict(),
            objects=objects,
            embedding=embedding,
            hazards=hazards,
            timings_ms=watch.finish(),
        )

    def _dropped(
        self,
        reason: str,
        image_bgr: np.ndarray,
        recent_hashes: list[str],
        quality: QualityReport,
        enhancement: dict | None,
        watch: Stopwatch,
    ) -> AnalyzeResponse:
        """A frame rejected before the expensive models: only the cheap fields are filled in."""
        frame_hash = phash(image_bgr)
        return AnalyzeResponse(
            keep=False,
            drop_reason=reason,
            phash=frame_hash,
            nearest_distance=nearest_distance(frame_hash, recent_hashes),
            quality=quality.to_dict(),
            enhancement=enhancement,
            ocr=None,
            objects=[],
            embedding=None,
            hazards=None,
            timings_ms=watch.finish(),
        )

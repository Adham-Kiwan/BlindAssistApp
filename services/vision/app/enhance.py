"""P1-T03: repair dark or blurry frames, and decide whether a frame is worth repairing.

Also the pre-processing bonus (Phase 8 compares OCR before/after this step).
"""

from dataclasses import dataclass, field

import cv2
import numpy as np

from app.quality import QualityReport, assess_quality

# Below this the frame is almost black: the information is simply not in the picture, and
# amplifying it would only make noise. Blur alone never drops a frame (D-078): a plain door on a
# white wall has few edges even in focus, and CLIP / YOLO / the assistant still work on soft frames.
HOPELESS_BRIGHTNESS = 12.0  # mean gray level

TARGET_BRIGHTNESS = 110.0  # where gamma tries to bring a dark frame
CLAHE_CLIP = 2.0  # contrast limit: higher = stronger local contrast but more noise
UNSHARP_AMOUNT = 1.5  # sharpened = original * 1.5 - blurred * 0.5
UNSHARP_SIGMA = 2.0


@dataclass
class EnhanceResult:
    recoverable: bool  # False = do not bother, the frame cannot be rescued
    applied: list[str] = field(default_factory=list)  # e.g. ["gamma", "clahe", "unsharp"]
    image: np.ndarray | None = None  # the enhanced frame (the original when nothing was applied)
    before: dict = field(default_factory=dict)  # quality numbers before
    after: dict = field(default_factory=dict)  # quality numbers after

    def to_dict(self) -> dict:
        """JSON-friendly summary (no pixels)."""
        return {
            "recoverable": self.recoverable,
            "applied": self.applied,
            "before": self.before,
            "after": self.after,
        }


def brighten(image_bgr: np.ndarray, brightness: float) -> np.ndarray:
    """Gamma correction (lifts dark tones most) followed by CLAHE (local contrast)."""
    # Pick gamma so the current mean maps to TARGET_BRIGHTNESS: (mean/255) ** gamma = target/255.
    gamma = np.log(TARGET_BRIGHTNESS / 255) / np.log(max(brightness, 1.0) / 255)
    gamma = float(np.clip(gamma, 0.3, 1.0))
    table = np.array([255 * (i / 255) ** gamma for i in range(256)], dtype=np.uint8)
    lifted = cv2.LUT(image_bgr, table)

    # CLAHE on the lightness channel only, so colours are not distorted.
    lab = cv2.cvtColor(lifted, cv2.COLOR_BGR2LAB)
    clahe = cv2.createCLAHE(clipLimit=CLAHE_CLIP, tileGridSize=(8, 8))
    lab[:, :, 0] = clahe.apply(lab[:, :, 0])
    return cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)


def sharpen(image_bgr: np.ndarray) -> np.ndarray:
    """Unsharp mask: add back the difference between the image and a blurred copy of it."""
    blurred = cv2.GaussianBlur(image_bgr, (0, 0), UNSHARP_SIGMA)
    return cv2.addWeighted(image_bgr, UNSHARP_AMOUNT, blurred, 1 - UNSHARP_AMOUNT, 0)


def enhance(image_bgr: np.ndarray, quality: QualityReport) -> EnhanceResult:
    if quality.brightness < HOPELESS_BRIGHTNESS:
        return EnhanceResult(recoverable=False, image=image_bgr, before=quality.to_dict())

    result = image_bgr
    applied = []
    if "dark" in quality.labels:
        result = brighten(result, quality.brightness)
        applied += ["gamma", "clahe"]
    if "blurry" in quality.labels:
        result = sharpen(result)
        applied.append("unsharp")

    after = assess_quality(result).to_dict() if applied else quality.to_dict()
    return EnhanceResult(True, applied, result, quality.to_dict(), after)

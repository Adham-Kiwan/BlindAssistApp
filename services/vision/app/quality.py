"""P1-T01: cheap frame-quality checks. Pure OpenCV/numpy, no ML, a few milliseconds per frame.

These run first so that blurry or black frames are dropped before any expensive model runs.
"""

from dataclasses import asdict, dataclass

import cv2
import numpy as np

# Every frame is shrunk to this width before measuring, so the numbers mean the same thing
# whatever resolution the phone sends (the Laplacian variance grows with resolution).
MEASURE_WIDTH = 640

# Thresholds: calibrated on the fixtures (see docs/services/vision.md for the measured values).
BLURRY_BELOW = 100.0  # variance of Laplacian under this -> too blurry to read
DARK_BELOW = 60.0  # mean gray level (0-255) under this -> too dark
BRIGHT_ABOVE = 200.0  # mean gray level over this -> washed out
LOW_CONTRAST_BELOW = 25.0  # gray-level standard deviation under this -> flat, no detail
NORMALISED_CONTRAST = 50.0  # sharpness is measured as if the frame had this contrast (see below)
CLIP_LEVEL = 5  # pixels <= 5 count as crushed black, >= 250 as blown white
CLIPPED_ABOVE = 0.4  # more than 40% of pixels crushed or blown -> clipping problem


@dataclass
class QualityReport:
    sharpness: float  # variance of the Laplacian: high = sharp edges, low = blur
    brightness: float  # mean gray level 0-255
    contrast: float  # standard deviation of gray levels
    clipped_dark: float  # fraction of near-black pixels (0-1)
    clipped_bright: float  # fraction of near-white pixels (0-1)
    labels: list[str]  # any of: blurry, dark, bright, low_contrast, clipped

    def to_dict(self) -> dict:
        return asdict(self)


def to_measure_gray(image_bgr: np.ndarray) -> np.ndarray:
    """Grayscale copy, shrunk to MEASURE_WIDTH when wider, so big photos measure like small ones.

    Never enlarged (D-078): enlarging adds no detail, it only softens the edges, so a sharp 480-px
    phone frame would score as blurry (the iPhone's door frame: 18.4 native, 7.8 enlarged).
    """
    height, width = image_bgr.shape[:2]
    if width > MEASURE_WIDTH:
        scale = MEASURE_WIDTH / width
        image_bgr = cv2.resize(
            image_bgr, (MEASURE_WIDTH, max(1, round(height * scale))), interpolation=cv2.INTER_AREA
        )
    return cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)


def assess_quality(image_bgr: np.ndarray) -> QualityReport:
    gray = to_measure_gray(image_bgr)

    # Laplacian = second derivative: it responds to sudden brightness changes (edges).
    # A blurry image has no sudden changes, so the variance of the response is small.
    # A dark frame has weak edges everywhere, which would look "blurry" even when it is perfectly
    # focused. So we first rescale the gray levels to a standard contrast (std = 50), then measure.
    contrast = float(gray.std())
    brightness = float(gray.mean())
    normalised = gray.astype(np.float64) * (NORMALISED_CONTRAST / max(contrast, 1.0))
    sharpness = float(cv2.Laplacian(normalised, cv2.CV_64F).var())
    clipped_dark = float((gray <= CLIP_LEVEL).mean())
    clipped_bright = float((gray >= 255 - CLIP_LEVEL).mean())

    labels = []
    if sharpness < BLURRY_BELOW:
        labels.append("blurry")
    if brightness < DARK_BELOW:
        labels.append("dark")
    if brightness > BRIGHT_ABOVE:
        labels.append("bright")
    if contrast < LOW_CONTRAST_BELOW:
        labels.append("low_contrast")
    if clipped_dark + clipped_bright > CLIPPED_ABOVE:
        labels.append("clipped")

    return QualityReport(sharpness, brightness, contrast, clipped_dark, clipped_bright, labels)

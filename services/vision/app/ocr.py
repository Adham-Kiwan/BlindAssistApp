"""P1-T04: read text (English + French) with Tesseract, only if the frame looks like it has text.

Tesseract is slow (hundreds of ms) and a hallway frame with no sign would only produce garbage,
so a cheap shape-based gate decides first whether to run it at all.
"""

from dataclasses import asdict, dataclass, field

import cv2
import numpy as np
import pytesseract

from app.quality import to_measure_gray

LANGUAGES = "eng+fra"
# Tesseract confidence 0-100. 70, not 50 (P9-T11, D-086): on the real phone frames right words
# scored 78-96 (one 58) and stray marks 50-95, mostly below 70.
MIN_WORD_CONFIDENCE = 70
MIN_TEXT_BLOBS = (
    2  # "letter-line" shapes needed before we try OCR (a gate should err towards running OCR)
)
MAX_REGIONS = 8  # OCR at most this many text lines per frame
CROP_PADDING = 8  # extra pixels around each line so letters are not cut off

# A letter-line blob: letters of a word merge into one wide, short rectangle.
MIN_BLOB_HEIGHT = 10
MAX_BLOB_HEIGHT = 120
# width / height. 1.3, not 1.5 (P9-T11, D-086): a short word such as "12" on a sign is about 1.4.
MIN_BLOB_ASPECT = 1.3


@dataclass
class OcrResult:
    ran: bool  # False when the text gate said "no text here"
    text: str = ""
    mean_confidence: float = 0.0
    words: list[dict] = field(
        default_factory=list
    )  # {text, confidence, bbox:[x, y, w, h]} in measured pixels

    def to_dict(self) -> dict:
        return asdict(self)


def contour_depth(hierarchy: np.ndarray, index: int) -> int:
    """How many shapes enclose this one (0 = outermost).

    hierarchy[0][i][3] is the index of shape i's parent (-1 = none).
    """
    depth = 0
    parent = hierarchy[0][index][3]
    while parent != -1:
        depth += 1
        parent = hierarchy[0][parent][3]
    return depth


def find_text_regions(gray: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Cheap text detector: letters have lots of small edges packed into short horizontal runs.

    Returns (x, y, w, h) boxes of the likely text lines, biggest first.
    """
    # Morphological gradient = bright-minus-dark neighbourhood = the outline of every shape.
    edges = cv2.morphologyEx(
        gray, cv2.MORPH_GRADIENT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    )
    _, binary = cv2.threshold(edges, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    # Smear horizontally so neighbouring letters fuse into one blob per word/line.
    joined = cv2.morphologyEx(
        binary, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (15, 1))
    )
    # P9-T11 (D-086): a printed sign is text INSIDE the outline of its sheet. "Outermost shapes
    # only" (RETR_EXTERNAL) returned just the sheet, so the words were never found. RETR_TREE gives
    # every shape with its depth: even depth = the outer edge of a shape (a sheet, or a word in it),
    # odd depth = the inner edge of a hole. Holes are skipped: textures (a wall, a flower) are full
    # of them and would open the gate on pictures without text.
    contours, hierarchy = cv2.findContours(joined, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)

    boxes = []
    for index, contour in enumerate(contours):
        if contour_depth(hierarchy, index) % 2 == 1:
            continue  # the inside edge of a hole, not a shape of its own
        x, y, w, h = cv2.boundingRect(contour)
        if MIN_BLOB_HEIGHT <= h <= MAX_BLOB_HEIGHT and w / h >= MIN_BLOB_ASPECT:
            boxes.append((x, y, w, h))
    boxes.sort(key=lambda box: box[2] * box[3], reverse=True)
    return boxes


def prepare_crop(gray: np.ndarray, box: tuple[int, int, int, int]) -> tuple[np.ndarray, int, int]:
    """Cut out one text line as black text on white (what Tesseract likes best).

    Returns the crop and the (x, y) of its top-left corner in the full frame.
    """
    x, y, w, h = box
    x0, y0 = max(0, x - CROP_PADDING), max(0, y - CROP_PADDING)
    crop = gray[y0 : y + h + CROP_PADDING, x0 : x + w + CROP_PADDING]
    # Otsu picks the threshold that best separates "text" from "background" inside THIS crop only.
    # Doing it per crop (not for the whole frame) is what makes white-on-green signs work.
    _, binary = cv2.threshold(crop, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    # Text is the minority of a crop's pixels: if black is the majority, text is white -> invert.
    if (binary == 0).mean() > 0.5:
        binary = cv2.bitwise_not(binary)
    return binary, x0, y0


def read_text(image_bgr: np.ndarray, force: bool = False) -> OcrResult:
    gray = to_measure_gray(image_bgr)
    boxes = find_text_regions(gray)
    if not boxes and force:
        boxes = [(0, 0, gray.shape[1], gray.shape[0])]  # caller insists: read the whole frame
    if len(boxes) < MIN_TEXT_BLOBS and not force:
        return OcrResult(ran=False)

    words = []
    # Keep the biggest regions (the cap bounds latency), then read them in reading order.
    for box in sorted(boxes[:MAX_REGIONS], key=lambda b: (b[1], b[0])):
        crop, offset_x, offset_y = prepare_crop(gray, box)
        # psm 6 = "one uniform block of text", right for a single line or sign.
        data = pytesseract.image_to_data(
            crop, lang=LANGUAGES, config="--psm 6", output_type=pytesseract.Output.DICT
        )
        for i, word in enumerate(data["text"]):
            confidence = float(data["conf"][i])
            if word.strip() and confidence >= MIN_WORD_CONFIDENCE:
                bbox = [
                    data["left"][i] + offset_x,
                    data["top"][i] + offset_y,
                    data["width"][i],
                    data["height"][i],
                ]
                words.append({"text": word.strip(), "confidence": confidence, "bbox": bbox})

    text = " ".join(w["text"] for w in words)
    mean = sum(w["confidence"] for w in words) / len(words) if words else 0.0
    return OcrResult(ran=True, text=text, mean_confidence=mean, words=words)


def read_best(original_bgr: np.ndarray, repaired_bgr: np.ndarray) -> tuple[OcrResult, str]:
    """P8 (D-077): read the original and the repaired frame; keep the one Tesseract trusts more.

    Repairing (app/enhance.py) helps a very dark frame but can also amplify sensor noise until the
    text is lost. Tesseract's mean word confidence says which reading is better without knowing
    the right answer. A reading that found nothing has confidence 0. Ties keep the original.
    Returns (result, "original" or "repaired").
    """
    original = read_text(original_bgr)
    repaired = read_text(repaired_bgr)
    if repaired.mean_confidence > original.mean_confidence:
        return repaired, "repaired"
    return original, "original"

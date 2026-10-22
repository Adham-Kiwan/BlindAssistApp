"""P1-T05: find objects (person, bus, door-like things...) with YOLOv8 nano.

Only object CLASSES are detected. There is no face model and no identification of people:
"person" is just one of the 80 COCO labels.
"""

import urllib.request
from pathlib import Path

import numpy as np
from ultralytics import YOLO

WEIGHTS_URL = "https://github.com/ultralytics/assets/releases/download/v8.3.0/yolov8n.pt"
WEIGHTS_PATH = Path.home() / ".cache" / "yolo" / "yolov8n.pt"  # lives in the `models` Docker volume
MIN_CONFIDENCE = 0.35  # below this YOLO is guessing; we prefer to miss than to invent


class Detector:
    def __init__(self) -> None:
        if not WEIGHTS_PATH.exists():
            WEIGHTS_PATH.parent.mkdir(parents=True, exist_ok=True)
            urllib.request.urlretrieve(WEIGHTS_URL, WEIGHTS_PATH)
        self.model = YOLO(str(WEIGHTS_PATH))

    def detect(self, image_bgr: np.ndarray) -> list[dict]:
        """[{label, confidence, bbox:[x1, y1, x2, y2]}], bbox as fractions (0-1) of the image."""
        result = self.model.predict(image_bgr, conf=MIN_CONFIDENCE, verbose=False, device="cpu")[0]
        objects = []
        for box in result.boxes:
            objects.append(
                {
                    "label": result.names[int(box.cls)],
                    "confidence": round(float(box.conf), 3),
                    "bbox": [round(v, 3) for v in box.xyxyn[0].tolist()],
                }
            )
        return objects

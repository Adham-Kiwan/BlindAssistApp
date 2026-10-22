"""P1-T09: how long does each stage take? Run inside the container (that is the real environment).

    python -m app.benchmark [--runs 20]

Prints a table with the median (p50) and slow-case (p95) time of every stage. The numbers go into
docs/services/vision.md. Each fixture is sent with an empty history, so it is never a "duplicate".
"""

import argparse
import json
import math
from pathlib import Path

import cv2

from app.detect import Detector
from app.embed import Embedder
from app.pipeline import Pipeline

FIXTURES = Path(__file__).resolve().parent.parent / "fixtures"
STAGES = ["quality", "enhance", "dedupe", "ocr", "detect", "embed", "total"]


def percentile(values: list[float], fraction: float) -> float:
    """Nearest-rank percentile: the value that `fraction` of the measurements are below."""
    ordered = sorted(values)
    return ordered[max(0, math.ceil(fraction * len(ordered)) - 1)]


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.benchmark")
    parser.add_argument("--runs", type=int, default=20)
    runs = parser.parse_args().runs

    pipeline = Pipeline(Detector(), Embedder())
    expected = json.loads((FIXTURES / "expected.json").read_text())
    # Representative frames: text signs, a busy street, a dark frame, and two that get dropped.
    names = ["sharp_text_en.jpg", "sharp_text_fr.jpg", "bus.jpg", "flower.jpg", "dark.jpg"]
    names += [n for n in ["blurry.jpg", "very_dark.jpg"] if n in expected["quality"]]

    print(f"{runs} runs per image, history empty. Times in ms: p50 / p95\n")
    print("| image | verdict | " + " | ".join(STAGES) + " |")
    print("|---|---|" + "---|" * len(STAGES))
    for name in names:
        frame = cv2.imread(str(FIXTURES / name))
        pipeline.analyze(frame, [])  # warm-up: the first call is slower (lazy initialisation)
        results = [pipeline.analyze(frame, []) for _ in range(runs)]
        cells = []
        for stage in STAGES:
            values = [getattr(r.timings_ms, stage) for r in results if getattr(r.timings_ms, stage)]
            cells.append(
                f"{percentile(values, 0.5):.0f} / {percentile(values, 0.95):.0f}" if values else "-"
            )
        verdict = "kept" if results[0].keep else f"dropped ({results[0].drop_reason})"
        print(f"| {name} | {verdict} | " + " | ".join(cells) + " |")


if __name__ == "__main__":
    main()

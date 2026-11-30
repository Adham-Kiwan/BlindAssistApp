"""P9-T11: hazard scores on the labelled phone frames, and a threshold sweep (D-080).

    docker compose run --rm -v ./docs/eval/dataset:/eval:ro vision python -m app.evalhazards /eval
    ... python -m app.evalhazards /eval --json      (the same numbers as JSON, for make eval)

For every labelled frame it computes the hazard scores the pipeline would (repair a blurry or dark
frame first, then YOLO + CLIP on the working image, app/pipeline.py), and compares "likely" with the
label (closed_door / obstacle / none; "unsure" frames are left out). Per frame, so before the API's
confirmation (2 of 3 frames) and cooldown (apps/api/src/alerts/hazardAlerts.js).
  hits          labelled hazard frames where that kind is likely
  false alarms  frames labelled with another hazard or none where that kind is likely
The sweep repeats the count for other thresholds, to choose them from real frames (P8 chose them
from 13 internet photos). Stairs are not in the room (D-081): only door and obstacle are swept.
"""

import contextlib
import json
import sys
from pathlib import Path

import cv2

from app.enhance import enhance
from app.hazards import HAZARD_THRESHOLDS
from app.quality import assess_quality

SWEEP = {
    "closed_door": [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95],
    "obstacle": [0.2, 0.25, 0.3, 0.35, 0.4, 0.5],
}


def working_image(image_bgr):
    """The image YOLO and CLIP see in the pipeline: repaired when blurry or dark and repairable."""
    quality = assess_quality(image_bgr)
    if "blurry" in quality.labels or "dark" in quality.labels:
        repaired = enhance(image_bgr, quality)
        if repaired.recoverable:
            return repaired.image
    return image_bgr


def count(rows, kind, threshold):
    """Hits and false alarms for one kind at one threshold."""
    hazard = [r for r in rows if r["label"] == kind]
    other = [r for r in rows if r["label"] != kind]
    return {
        "threshold": threshold,
        "hits": sum(r["scores"][kind] >= threshold for r in hazard),
        "hazard_frames": len(hazard),
        "false_alarms": sum(r["scores"][kind] >= threshold for r in other),
        "other_frames": len(other),
    }


def evaluate(dataset: Path) -> dict:
    labels = json.loads((dataset / "labels.json").read_text(encoding="utf-8"))
    # The model libraries print set-up messages on stdout when they are imported ("Creating new
    # Ultralytics Settings…" in a fresh container); --json must print nothing but the JSON, so they
    # are imported here, with stdout sent to stderr.
    with contextlib.redirect_stdout(sys.stderr):
        from app.detect import Detector
        from app.embed import Embedder
        from app.hazards import HazardScorer

        detector, embedder = Detector(), Embedder()
        scorer = HazardScorer(embedder)
    rows = []
    for frame in labels["frames"]:
        if frame["hazard"] == "unsure":
            continue
        image = working_image(cv2.imread(str(dataset / "frames" / frame["file"])))
        objects = detector.detect(image)
        scores = {s["kind"]: s["score"] for s in scorer.score(embedder.embed_image(image), objects)}
        rows.append(
            {
                "file": frame["file"],
                "label": frame["hazard"],
                "scores": scores,
                "objects": sorted({o["label"] for o in objects}),
            }
        )
    return {
        "frames": len(rows),
        "current": {k: count(rows, k, HAZARD_THRESHOLDS[k]) for k in SWEEP},
        "sweep": {k: [count(rows, k, t) for t in values] for k, values in SWEEP.items()},
        "rows": rows,
    }


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: python -m app.evalhazards <dataset folder> [--json]", file=sys.stderr)
        return 2
    result = evaluate(Path(sys.argv[1]))
    if "--json" in sys.argv:
        print(json.dumps(result, indent=2))
        return 0
    for r in result["rows"]:
        if r["label"] != "none" or max(r["scores"]["closed_door"], r["scores"]["obstacle"]) >= 0.3:
            s = r["scores"]
            print(
                f"{r['file']} label {r['label']:12} door {s['closed_door']:.2f} "
                f"obstacle {s['obstacle']:.2f}  objects {r['objects']}"
            )
    for kind, steps in result["sweep"].items():
        print(f"\n{kind} (current threshold {HAZARD_THRESHOLDS[kind]}):")
        for c in steps:
            print(
                f"  {c['threshold']:.2f}: hits {c['hits']}/{c['hazard_frames']}, "
                f"false alarms {c['false_alarms']}/{c['other_frames']}"
            )
    return 0


if __name__ == "__main__":
    sys.exit(main())

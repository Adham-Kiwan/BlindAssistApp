"""P8-T04: pre-processing showcase. Does repairing a dark or blurry frame help OCR read it?

Run inside the container:
    python -m app.showcase [--out DIR]      (default DIR: fixtures/out/showcase)

1. Take the two sharp sign fixtures, whose text we know exactly.
2. Spoil each one in the ways a phone camera does (DEGRADATIONS below): darker, blurrier, both,
   plus sensor noise. Fixed numbers and a fixed random seed, so every run gives the same images.
3. Read each spoiled image with OCR three ways and compare each text with the right text (CER):
   - "before": the spoiled image as it is;
   - "after":  the image repaired by app/enhance.py alone;
   - "best":   what the pipeline really does since D-077: read both, keep the more confident one.
4. Write the numbers to DIR/preprocessing-showcase.json and a few before/after pictures.

The first run (P8 final test) showed that "after" alone is worse than "before" on noisy frames,
which led to D-077. check_fixtures.py (section `showcase`) fails unless "best" lowers the average
error and makes no image worse.
"""

import argparse
import json
import time
from pathlib import Path

import cv2
import numpy as np

from app.enhance import enhance
from app.ocr import read_best, read_text
from app.quality import assess_quality
from app.textmetrics import character_error_rate

FIXTURES = Path(__file__).parent.parent / "fixtures"

# The right text on each sign (written by make_fixtures.py).
SIGNS = {
    "sharp_text_en.jpg": "EXIT PUSH TO OPEN",
    "sharp_text_fr.jpg": "SORTIE DE SECOURS à é",
}

# name: (brightness factor, blur sigma, noise sigma). 1.0 / 0 / 0 = unchanged.
DEGRADATIONS = {
    "dark_35": (0.35, 0.0, 0.0),
    "dark_20": (0.20, 0.0, 0.0),
    "dark_12": (0.12, 0.0, 0.0),
    "blur_10": (1.0, 1.0, 0.0),
    "blur_15": (1.0, 1.5, 0.0),
    "dark_25_blur_10": (0.25, 1.0, 0.0),
    "dark_20_noise_4": (0.20, 0.0, 4.0),
    "dark_30_blur_08_noise_3": (0.30, 0.8, 3.0),
}

# Written as pictures for the docs (the others are only in the JSON).
PICTURES = ["dark_20", "blur_15", "dark_25_blur_10", "dark_20_noise_4"]


def degrade(image: np.ndarray, brightness: float, blur: float, noise: float) -> np.ndarray:
    """Spoil a sharp frame: blur (the lens), then darken (the light), then noise (the sensor)."""
    result = image.astype(np.float32)
    if blur > 0:
        result = cv2.GaussianBlur(result, (0, 0), blur)
    result *= brightness
    if noise > 0:
        rng = np.random.RandomState(42)  # fixed seed: the same "noise" every run
        result += rng.normal(0, noise, result.shape)
    return np.clip(result, 0, 255).astype(np.uint8)


def compare(image: np.ndarray, reference: str) -> dict:
    """OCR before, after enhancement alone, and best-of-two (the pipeline, D-077) on one image."""
    quality = assess_quality(image)
    start = time.perf_counter()
    before = read_text(image)
    before_ms = (time.perf_counter() - start) * 1000

    repaired = enhance(image, quality)
    row = {
        "labels": quality.labels,
        "applied": repaired.applied,
        "recoverable": repaired.recoverable,
        "quality_before": {k: quality.to_dict()[k] for k in ("brightness", "sharpness")},
        "text_before": before.text,
        "cer_before": character_error_rate(before.text, reference),
        "ocr_ms_before": round(before_ms, 1),
    }
    if not repaired.recoverable:
        # The pipeline drops such a frame, so there is no "after" to compare.
        return row | {"text_after": None, "cer_after": None, "cer_best": None}

    start = time.perf_counter()
    after = read_text(repaired.image)
    after_ms = (time.perf_counter() - start) * 1000
    best, source = read_best(image, repaired.image)  # exactly the pipeline's call
    return row | {
        "quality_after": {k: repaired.after[k] for k in ("brightness", "sharpness")},
        "text_after": after.text,
        "cer_after": character_error_rate(after.text, reference),
        "ocr_ms_after": round(after_ms, 1),
        "ocr_source": source,
        "text_best": best.text,
        "cer_best": character_error_rate(best.text, reference),
        "image_after": repaired.image,  # removed before writing JSON
    }


def run_showcase() -> dict:
    """Every sign x every degradation. Returns {rows: [...], summary: {...}}."""
    rows = []
    for sign, reference in SIGNS.items():
        sharp = cv2.imread(str(FIXTURES / sign))
        for name, (brightness, blur, noise) in DEGRADATIONS.items():
            spoiled = degrade(sharp, brightness, blur, noise)
            row = {"sign": sign, "degradation": name, "reference": reference}
            row |= compare(spoiled, reference)
            row["image_before"] = spoiled
            rows.append(row)

    compared = [r for r in rows if r["cer_after"] is not None]
    summary = {
        "images": len(rows),
        "compared": len(compared),
        "dropped_unrecoverable": len(rows) - len(compared),
        "mean_cer_before": mean([r["cer_before"] for r in compared]),
        # enhancement alone (kept to show why D-077 was needed)
        "mean_cer_after": mean([r["cer_after"] for r in compared]),
        "after_improved": sum(r["cer_after"] < r["cer_before"] for r in compared),
        "after_worse": sum(r["cer_after"] > r["cer_before"] for r in compared),
        # the pipeline: best of two (D-077)
        "mean_cer_best": mean([r["cer_best"] for r in compared]),
        "improved": sum(r["cer_best"] < r["cer_before"] for r in compared),
        "unchanged": sum(r["cer_best"] == r["cer_before"] for r in compared),
        "worse": sum(r["cer_best"] > r["cer_before"] for r in compared),
    }
    return {"rows": rows, "summary": summary}


def mean(values: list[float]) -> float:
    return round(sum(values) / len(values), 3) if values else 0.0


def write_results(result: dict, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for row in result["rows"]:
        stem = f"{Path(row['sign']).stem}_{row['degradation']}"
        if row["degradation"] in PICTURES and row.get("image_after") is not None:
            cv2.imwrite(str(out / f"{stem}_before.jpg"), row["image_before"])
            cv2.imwrite(str(out / f"{stem}_after.jpg"), row["image_after"])
    clean = [
        {k: v for k, v in row.items() if k not in ("image_before", "image_after")}
        for row in result["rows"]
    ]
    data = {"summary": result["summary"], "rows": clean}
    (out / "preprocessing-showcase.json").write_text(json.dumps(data, indent=2, ensure_ascii=False))


def print_table(result: dict) -> None:
    print("| sign | degradation | repair applied | CER before | CER repaired only | CER pipeline |")
    print("| --- | --- | --- | --- | --- | --- |")
    for r in result["rows"]:
        applied = "+".join(r["applied"]) or "-"
        if r["cer_after"] is None:
            after = best = "dropped"
        else:
            after, best = f"{r['cer_after']:.2f}", f"{r['cer_best']:.2f} ({r['ocr_source']})"
        print(
            f"| {r['sign']} | {r['degradation']} | {applied} | {r['cer_before']:.2f} "
            f"| {after} | {best} |"
        )
    print("\n", json.dumps(result["summary"]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default=str(FIXTURES / "out" / "showcase"))
    args = parser.parse_args()
    showcase = run_showcase()
    write_results(showcase, Path(args.out))
    print_table(showcase)

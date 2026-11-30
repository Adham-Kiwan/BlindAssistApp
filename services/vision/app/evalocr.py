"""P9-T04: how well are the real signs read? OCR scored on the labelled phone frames (D-080).

    docker compose run --rm -v ./docs/eval/dataset:/eval:ro vision python -m app.evalocr /eval
    ... python -m app.evalocr /eval --json      (the same numbers as JSON, for make eval)

For every frame whose label has readable text (ocr_reference not null or empty) it reads the frame
with the same steps as Pipeline._analyze (app/pipeline.py): check the quality, repair a blurry or
dark frame, then OCR with read_best (both versions, D-077) or read_text. It reports:
  CER            character error rate against the label (app/textmetrics.py), 0 = perfect;
  words read     share of the sign's words found exactly in the OCR text (easier to picture);
  gate skipped   frames where the text gate decided "no text" and Tesseract never ran (D-084);
  forced         the same frames read with the gate switched off, to show what the gate costs;
  false text     frames labelled "no text" where OCR still produced words (noise for search).
Frames labelled null (text too blurred or cut off for a person) are left out.
"""

import json
import sys
from pathlib import Path

import cv2

from app.enhance import enhance
from app.ocr import read_best, read_text
from app.quality import assess_quality
from app.textmetrics import character_error_rate, normalise


def read_like_pipeline(image_bgr):
    """The OCR steps of Pipeline._analyze, without the duplicate check and the models.

    Returns (OcrResult or None, working image). None = the pipeline would drop the frame as
    unrecoverable before any OCR.
    """
    quality = assess_quality(image_bgr)
    if "blurry" in quality.labels or "dark" in quality.labels:
        repaired = enhance(image_bgr, quality)
        if not repaired.recoverable:
            return None, image_bgr
        if repaired.to_dict()["applied"]:
            return read_best(image_bgr, repaired.image)[0], repaired.image
        return read_text(repaired.image), repaired.image
    return read_text(image_bgr), image_bgr


def words_read(ocr_text: str, reference: str) -> float:
    """Share of the reference words that appear in the OCR text (accents and case ignored)."""
    wanted = normalise(reference).split()
    found = set(normalise(ocr_text).split())
    return sum(word in found for word in wanted) / len(wanted)


def mean(values):
    return round(sum(values) / len(values), 3) if values else None


def evaluate(dataset: Path) -> dict:
    labels = json.loads((dataset / "labels.json").read_text(encoding="utf-8"))
    rows, false_text = [], []
    for frame in labels["frames"]:
        reference = frame["ocr_reference"]
        if reference is None:
            continue  # unreadable for a person too: not scored
        image = cv2.imread(str(dataset / "frames" / frame["file"]))
        ocr, working = read_like_pipeline(image)
        text = ocr.text if ocr else ""
        if reference == "":
            if text.strip():
                false_text.append({"file": frame["file"], "ocr": text})
            continue
        forced = read_text(working, force=True).text
        rows.append(
            {
                "file": frame["file"],
                "reference": reference,
                "ocr": text,
                "ran": bool(ocr and ocr.ran),
                "cer": character_error_rate(text, reference),
                "words_read": round(words_read(text, reference), 3),
                "forced_ocr": forced,
                "forced_cer": character_error_rate(forced, reference),
                "forced_words_read": round(words_read(forced, reference), 3),
            }
        )
    no_text_frames = sum(1 for f in labels["frames"] if f["ocr_reference"] == "")
    return {
        "frames_with_text": len(rows),
        "mean_cer": mean([r["cer"] for r in rows]),
        "mean_words_read": mean([r["words_read"] for r in rows]),
        "gate_skipped": sum(1 for r in rows if not r["ran"]),
        "forced_mean_cer": mean([r["forced_cer"] for r in rows]),
        "forced_mean_words_read": mean([r["forced_words_read"] for r in rows]),
        "no_text_frames": no_text_frames,
        "false_text_frames": len(false_text),
        "rows": rows,
        "false_text": false_text,
    }


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: python -m app.evalocr <dataset folder> [--json]", file=sys.stderr)
        return 2
    result = evaluate(Path(sys.argv[1]))
    if "--json" in sys.argv:
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    for r in result["rows"]:
        gate = "" if r["ran"] else "  [gate skipped]"
        print(f"{r['file']}  CER {r['cer']:.2f}  {r['reference']!r} <- {r['ocr']!r}{gate}")
    print(
        f"\n{result['frames_with_text']} frames with readable text: "
        f"mean CER {result['mean_cer']}, words read {result['mean_words_read']:.0%}, "
        f"gate skipped {result['gate_skipped']}"
    )
    print(
        f"with the gate off: mean CER {result['forced_mean_cer']}, "
        f"words read {result['forced_mean_words_read']:.0%}"
    )
    print(
        f"false text: {result['false_text_frames']} of {result['no_text_frames']} "
        "frames without text produced words"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Scripted smoke check for the vision service (our replacement for unit tests, see D-003).

Run inside the container:  python check_fixtures.py [section ...]
Sections: quality dedupe enhance ocr detect embed api (default: all). Exit code 1 on any failure.
The expected answers live in fixtures/expected.json, so you can read what "correct" means.
"""

import json
import sys
import unicodedata
import urllib.request
from pathlib import Path

import cv2

FIXTURES = Path(__file__).parent / "fixtures"
OUT = FIXTURES / "out"
EXPECTED = json.loads((FIXTURES / "expected.json").read_text())
failures = 0


def check(name: str, ok: bool, detail: str = "") -> None:
    global failures
    failures += 0 if ok else 1
    print(f"  {'PASS' if ok else 'FAIL'}  {name}" + (f"  ({detail})" if detail else ""))


def load(name: str):
    image = cv2.imread(str(FIXTURES / name))
    assert image is not None, f"cannot read {name}"
    return image


def plain(text: str) -> str:
    """Uppercase and without accents, so OCR 'Sécours' still matches 'SECOURS'."""
    decomposed = unicodedata.normalize("NFD", text.upper())
    return "".join(c for c in decomposed if unicodedata.category(c) != "Mn")


def section_quality() -> None:
    from app.quality import assess_quality

    print("== quality ==")
    for name, expected in EXPECTED["quality"].items():
        report = assess_quality(load(name))
        check(
            f"{name} labelled {expected or 'ok'}",
            sorted(report.labels) == sorted(expected),
            f"got {report.labels}, sharpness={report.sharpness:.1f} "
            f"brightness={report.brightness:.1f} contrast={report.contrast:.1f}",
        )


def section_dedupe() -> None:
    from app.dedupe import hamming, is_new_scene, phash

    print("== dedupe ==")
    for name, original in EXPECTED["dedupe"]["duplicates"].items():
        new_hash, old_hash = phash(load(name)), phash(load(original))
        check(
            f"{name} is a duplicate of {original}",
            not is_new_scene(new_hash, [old_hash]),
            f"distance {hamming(new_hash, old_hash)}",
        )
    for name, others in EXPECTED["dedupe"]["new_scenes"].items():
        hashes = [phash(load(other)) for other in others]
        new_hash = phash(load(name))
        check(
            f"{name} is a new scene vs {others}",
            is_new_scene(new_hash, hashes),
            f"distances {[hamming(new_hash, h) for h in hashes]}",
        )


def section_enhance() -> None:
    from app.enhance import enhance
    from app.quality import assess_quality

    print("== enhance ==")
    OUT.mkdir(exist_ok=True)
    for name, expect in EXPECTED["enhance"].items():
        image = load(name)
        result = enhance(image, assess_quality(image))
        check(
            f"{name} recoverable={expect['recoverable']}",
            result.recoverable == expect["recoverable"],
        )
        if not expect["recoverable"]:
            continue
        metric = expect["improves"]
        before, after = result.before[metric], result.after[metric]
        check(
            f"{name} {metric} improves ({'+'.join(result.applied)})",
            after > before,
            f"{before:.1f} -> {after:.1f}",
        )
        stem = Path(name).stem
        cv2.imwrite(str(OUT / f"{stem}_before.jpg"), image)
        cv2.imwrite(str(OUT / f"{stem}_after.jpg"), result.image)


def section_ocr() -> None:
    from app.ocr import read_text

    print("== ocr ==")
    for name, words in EXPECTED["ocr"]["reads"].items():
        result = read_text(load(name))
        found = plain(result.text)
        missing = [w for w in words if w not in found]
        check(
            f"{name} reads {words}",
            result.ran and not missing,
            f"ran={result.ran} text={result.text!r}",
        )
    for name in EXPECTED["ocr"]["no_text"]:
        result = read_text(load(name))
        check(f"{name} skipped by the text gate", not result.ran)


def section_detect() -> None:
    from app.detect import Detector

    print("== detect ==")
    detector = Detector()
    for name, labels in EXPECTED["detect"].items():
        found = {o["label"] for o in detector.detect(load(name))}
        check(f"{name} contains {labels}", set(labels) <= found, f"found {sorted(found)}")


def section_embed() -> None:
    from app.embed import Embedder

    print("== embed ==")
    embedder = Embedder()
    names = EXPECTED["embed"]["images"]
    vectors = {n: embedder.embed_image(load(n)) for n in names}
    check("image vector has 512 numbers", all(len(v) == 512 for v in vectors.values()))
    for query, best in EXPECTED["embed"]["queries"].items():
        text_vector = embedder.embed_text(query)
        # Vectors have length 1, so the dot product is the cosine similarity.
        scores = {
            n: sum(a * b for a, b in zip(text_vector, v, strict=True)) for n, v in vectors.items()
        }
        top = max(scores, key=scores.get)
        check(
            f"'{query}' -> {best}",
            top == best,
            f"scores { {n: round(s, 3) for n, s in scores.items()} }",
        )


def section_api() -> None:
    print("== api ==")
    # Filled in by P1-T07 (POST /analyze and /embed-text on localhost:8000).
    try:
        urllib.request.urlopen("http://localhost:8000/health", timeout=5)
    except OSError as error:
        check("vision /health reachable", False, str(error))
        return
    check("vision /health reachable", True)


SECTIONS = {
    "quality": section_quality,
    "dedupe": section_dedupe,
    "enhance": section_enhance,
    "ocr": section_ocr,
    "detect": section_detect,
    "embed": section_embed,
    "api": section_api,
}

if __name__ == "__main__":
    wanted = sys.argv[1:] or list(SECTIONS)
    for section in wanted:
        SECTIONS[section]()
    print(f"\n{'FAILED' if failures else 'all vision checks passed'}")
    sys.exit(1 if failures else 0)

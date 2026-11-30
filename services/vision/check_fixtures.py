"""Scripted smoke check for the vision service (our replacement for unit tests, see D-003).

Run inside the container:  python check_fixtures.py [section ...]
Sections: quality dedupe enhance ocr detect embed hazards showcase api (default: all).
Exit code 1 on any failure.
The expected answers live in fixtures/expected.json, so you can read what "correct" means.
"""

import json
import sys
import unicodedata
import urllib.error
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
    # D-086 (P9-T11): on real phone frames the gate opens on most textless views anyway, and it now
    # looks inside printed signs; what matters is that a picture without text yields no words.
    for name in EXPECTED["ocr"]["no_text"]:
        result = read_text(load(name))
        detail = f"ran={result.ran} text={result.text!r}"
        check(f"{name} yields no text", not result.text.strip(), detail)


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


def section_hazards() -> None:
    """P8-T01: doors/stairs/obstacles must be "likely", empty hallways must stay quiet.

    Prints every score, so this is also where HAZARD_THRESHOLDS in app/hazards.py are tuned.
    """
    from app.detect import Detector
    from app.embed import Embedder
    from app.hazards import HazardScorer

    print("== hazards ==")
    embedder = Embedder()
    detector = Detector()
    scorer = HazardScorer(embedder)

    def scores_of(name: str) -> dict:
        image = load(f"hazards/{name}")
        hazards = scorer.score(embedder.embed_image(image), detector.detect(image))
        return {h["kind"]: h for h in hazards}

    def shown(found: dict) -> str:
        return " ".join(f"{k}={h['score']:.2f}" for k, h in found.items())

    for name, kind in EXPECTED["hazards"]["fires"].items():
        found = scores_of(name)
        check(f"{name} -> {kind} likely", found[kind]["likely"], shown(found))
    for name in EXPECTED["hazards"]["quiet"]:
        found = scores_of(name)
        loud = [k for k, h in found.items() if h["likely"]]
        check(f"{name} stays quiet", not loud, shown(found))


def section_showcase() -> None:
    """P8-T04: repair must lower the OCR error on the spoiled sign set (app/showcase.py, D-077)."""
    from app.showcase import run_showcase
    from app.textmetrics import character_error_rate

    print("== showcase ==")
    check("CER of identical text is 0", character_error_rate("Sortie", "SORTIE") == 0.0)
    check("CER of one wrong letter in EXIT is 0.25", character_error_rate("EXlT", "EXIT") == 0.25)

    summary = run_showcase()["summary"]
    detail = (
        f"mean CER before {summary['mean_cer_before']}, repaired only {summary['mean_cer_after']}, "
        f"pipeline {summary['mean_cer_best']}; pipeline {summary['improved']} better / "
        f"{summary['unchanged']} same / {summary['worse']} worse; "
        f"{summary['dropped_unrecoverable']} dropped"
    )
    check(
        "most spoiled images can be compared", summary["compared"] >= summary["images"] - 2, detail
    )
    # D-077: the pipeline reads both and keeps the more confident text; that must help on average
    # and never make an image worse than reading it unrepaired.
    check(
        "the pipeline's OCR (best of two, D-077) lowers the mean CER",
        summary["mean_cer_best"] < summary["mean_cer_before"],
        detail,
    )
    check("no image is read worse than without repair", summary["worse"] == 0, detail)


API = "http://localhost:8000"


def post_image(name: str, recent_hashes: str = "[]") -> tuple[int, dict]:
    """POST /analyze as a multipart form, the same way the Phase 2 ingest service will."""
    boundary = "----blindassist"
    image = (FIXTURES / name).read_bytes()
    head = f"--{boundary}\r\nContent-Disposition: form-data; "
    parts = [
        (head + f'name="recent_hashes"\r\n\r\n{recent_hashes}\r\n').encode(),
        (head + f'name="image"; filename="{name}"\r\nContent-Type: image/jpeg\r\n\r\n').encode(),
        image,
        f"\r\n--{boundary}--\r\n".encode(),
    ]
    request = urllib.request.Request(f"{API}/analyze", data=b"".join(parts))
    request.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
    return send(request)


def send(request: urllib.request.Request) -> tuple[int, dict]:
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.status, json.loads(response.read())
    except urllib.error.HTTPError as error:
        return error.code, {}


def section_api() -> None:
    print("== api ==")
    try:
        urllib.request.urlopen(f"{API}/health", timeout=5)
    except OSError as error:
        check("vision /health reachable", False, str(error))
        return
    check("vision /health reachable", True)

    status, first = post_image("sharp_text_fr.jpg")
    check("fresh frame is kept", status == 200 and first["keep"] and first["drop_reason"] is None)
    check("kept frame has a 512-number embedding", len(first.get("embedding") or []) == 512)
    check(
        "kept frame has 3 hazard scores (P8)",
        sorted(h["kind"] for h in first.get("hazards") or [])
        == ["closed_door", "obstacle", "stairs"],
    )
    check(
        "kept frame OCR reads SORTIE", "SORTIE" in plain(first["ocr"]["text"]), first["ocr"]["text"]
    )
    check(
        "every stage has a timing",
        all(k in first["timings_ms"] for k in ("quality", "ocr", "total")),
    )

    status, again = post_image("sharp_text_fr.jpg", json.dumps([first["phash"]]))
    check(
        "same frame with history is dropped as duplicate",
        status == 200 and not again["keep"] and again["drop_reason"] == "duplicate",
    )
    check(
        "dropped frame skipped OCR, objects and embedding",
        again["ocr"] is None and again["embedding"] is None and again["hazards"] is None,
    )

    status, blurry = post_image("blurry.jpg")
    check("blur alone is kept, labelled blurry (D-078)", blurry.get("keep") is True)
    status, black = post_image("very_dark.jpg")
    check(
        "an almost black frame is dropped as unrecoverable",
        black.get("drop_reason") == "unrecoverable",
    )

    status, _ = post_image("sharp_text_en.jpg", '["not-a-hash"]')
    check("malformed recent_hashes is rejected (422)", status == 422)

    body = json.dumps({"text": "une fleur"}).encode()
    request = urllib.request.Request(f"{API}/embed-text", data=body)
    request.add_header("Content-Type", "application/json")
    status, vector = send(request)
    check(
        "/embed-text returns 512 numbers", status == 200 and len(vector.get("embedding", [])) == 512
    )


SECTIONS = {
    "quality": section_quality,
    "dedupe": section_dedupe,
    "enhance": section_enhance,
    "ocr": section_ocr,
    "detect": section_detect,
    "embed": section_embed,
    "hazards": section_hazards,
    "showcase": section_showcase,
    "api": section_api,
}

if __name__ == "__main__":
    wanted = sys.argv[1:] or list(SECTIONS)
    for section in wanted:
        SECTIONS[section]()
    print(f"\n{'FAILED' if failures else 'all vision checks passed'}")
    sys.exit(1 if failures else 0)

# Vision service (`services/vision`, Python + FastAPI)

> Plain language on purpose: you must be able to explain every part to an instructor.

## What it does (2–3 sentences)

It examines **one camera frame** and answers: is it usable (sharp enough, bright enough)? have we already seen this scene? what text is on it (English/French)? which objects are in it? and what is its "meaning vector" for searching? Cheap checks run first and reject bad or duplicate frames, so the heavy models only run on frames worth keeping (this keeps the Mac cool). It is **stateless**: the caller sends the hashes of recently kept frames; the service stores nothing (D-020).

## Where it sits

```mermaid
flowchart LR
  Phone[iPhone camera] -- WebRTC --> MTX[MediaMTX]
  MTX -- RTSP --> Sampler[ffmpeg sampler in the API, ~1 fps]
  Sampler -- "POST /analyze (JPEG + recent_hashes)" --> Vision[Vision service]
  Vision -- "keep? OCR, objects, embedding" --> API[Express API]
  API --> DB[(PostgreSQL + pgvector)]
  Question["user question (EN/FR)"] --> API -- "POST /embed-text" --> Vision
```

## Main flow: one frame (sequence)

```mermaid
sequenceDiagram
  participant API as Express API
  participant V as Vision /analyze
  participant Q as quality.py
  participant E as enhance.py
  participant D as dedupe.py
  participant M as OCR + YOLO + CLIP
  API->>V: JPEG + recent_hashes
  V->>Q: sharpness, brightness, contrast, clipping
  alt blurry or dark
    V->>E: try to repair
    E-->>V: recoverable? repaired frame
  end
  alt almost black frame
    V-->>API: keep=false, reason "unrecoverable"
  else recoverable or fine
    V->>D: perceptual hash vs recent_hashes
    alt same scene as a recent frame
      V-->>API: keep=false, reason "duplicate"
    else new scene
      V->>M: OCR (only if text-like), objects, embedding
      M-->>V: results
      V-->>API: keep=true + everything + timings per stage
    end
  end
```

## File-by-file walkthrough

| File (`services/vision/…`)      | Job                                                                                                                                                                        | Key idea                                                                                         |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `app/quality.py`                | Sharpness, brightness, contrast, clipping + labels (`blurry`, `dark`, `bright`, `low_contrast`, `clipped`)                                                                 | Variance of the Laplacian = how many sharp edges there are                                       |
| `app/dedupe.py`                 | 64-bit perceptual hash and "is this a new scene?"                                                                                                                          | Similar pictures → hashes that differ in only a few bits                                         |
| `app/enhance.py`                | Repairs dark (gamma + CLAHE) and blurry (unsharp mask) frames; says if a frame is hopeless (almost black)                                                                  | Don't amplify noise: below a brightness floor we give up                                         |
| `app/ocr.py`                    | Finds text lines, then reads each with Tesseract (`eng+fra`); `read_best()` reads the original and the repaired frame and keeps the more confident text (D-077)            | Cheap shape test first; OCR each line separately with its own black/white split                  |
| `app/detect.py`                 | YOLOv8 nano object detection (label, confidence, box)                                                                                                                      | Classes only. **No faces, no identification.**                                                   |
| `app/embed.py`                  | CLIP image vector and multilingual text vector (512 numbers, length 1)                                                                                                     | Image and text live in one space, so "une fleur" finds the flower photo                          |
| `app/hazards.py`                | P8: "maybe a closed door / stairs / obstacle?" scores from the CLIP vector + YOLO boxes                                                                                    | Zero-shot: compare the frame's vector with a few sentences, softmax → shares; no training, ~1 ms |
| `app/textmetrics.py`            | P8: character error rate (CER) = Levenshtein distance / length of the right text                                                                                           | Reused by Phase 9 for the OCR metric                                                             |
| `app/showcase.py`               | P8: spoils the two sign fixtures (dark, blur, both, noise), reads them with OCR before and after `enhance()`, writes `preprocessing-showcase.json` + before/after pictures | Same steps as the pipeline, so it measures what the user really gets                             |
| `app/pipeline.py`               | Runs the stages in order, stops early, times every stage                                                                                                                   | The cooling design: cheap → expensive                                                            |
| `app/schemas.py`                | Pydantic models for the JSON in/out                                                                                                                                        | Validated at the boundary, like Zod on the JS side                                               |
| `app/main.py`                   | FastAPI: `/health`, `/analyze`, `/embed-text`; loads models once                                                                                                           | Models load at start-up, not per request                                                         |
| `app/cli.py`                    | `python -m app.cli analyze <img>`                                                                                                                                          | Same pipeline without the web server                                                             |
| `app/benchmark.py`              | p50/p95 per stage inside Docker                                                                                                                                            | Produces the latency table below                                                                 |
| `make_fixtures.py`, `fixtures/` | Synthetic test images + `expected.json`                                                                                                                                    | We know the right answer for each image                                                          |
| `fixtures/hazards/`             | 13 real CC0 / public-domain photos (doors, stairs, obstacles, empty hallways) + `SOURCES.md`                                                                               | CLIP needs photos; drawn doors would not test it                                                 |
| `check_fixtures.py`             | The smoke check run by `make verify PHASE=1`                                                                                                                               | Replaces unit tests (D-003)                                                                      |

## Algorithms explained simply

### Sharpness — variance of the Laplacian

The Laplacian filter responds to sudden brightness changes (edges). In a sharp image there are many strong edges, so the responses vary a lot (high variance). A blurred image has soft transitions, so the variance is low. We measure on a copy resized to 640 px wide, so the number does not depend on the phone's resolution.
**Problem found and fixed:** a dark frame has weak edges everywhere, so it looked "blurry" even when in focus (the dark fixture scored 19.9). We now rescale the gray levels to a fixed contrast (standard deviation 50) before measuring, and the dark fixture correctly scores ~581 and is only labelled `dark`.

### Brightness, contrast, clipping

Mean and standard deviation of the gray levels, plus the share of pixels that are almost black (≤ 5) or almost white (≥ 250). Labels are simple threshold comparisons (constants at the top of `quality.py`).

### Perceptual hash (pHash) and duplicates

1. Shrink the gray picture to 32×32 (throws away noise and fine detail).
2. DCT (a "which wave patterns does this picture contain" transform); keep the 8×8 lowest frequencies = the coarse layout of the scene.
3. Each of the 64 numbers becomes 1 bit: bigger than the median or not → a 64-bit fingerprint (written as 16 hex characters).
4. Two frames are "the same scene" if the fingerprints differ in **at most 8 bits** (Hamming distance).

It ignores overall brightness: the dark, blurry and sharp versions of one scene all hash within a few bits of each other (a very dark frame differed by 6 bits). That is why a hopeless frame is rejected for quality, not for being a duplicate.

### Enhancement and "recoverable?"

- **Dark** → gamma correction chosen so the average brightness goes to ~110 (it lifts dark tones most), then **CLAHE** (contrast-limited adaptive histogram equalization: it boosts contrast per small tile instead of globally, and the "limited" part avoids amplifying noise) on the lightness channel only, so colours stay natural.
- **Blurry** → **unsharp mask**: `sharpened = 1.5·image − 0.5·blurred`, which exaggerates the edges.
- **Recoverable?** If brightness < 12 the frame is almost black: the information is not in the picture any more, so we report `recoverable=false` and drop the frame instead of inventing detail.
- **Blur alone never drops a frame (D-078).** Until the iPhone check, sharpness < 20 also meant "hopeless". On the real phone stream that dropped 173 of 205 frames, including a clear closed door head-on (sharpness 8), because a smooth door on a plain wall has few edges even in focus, and because the 480-px phone frames were enlarged to 640 px before measuring, which softens every edge (18.4 → 7.8). Now frames are only shrunk for measuring, never enlarged, and a blurry frame is kept with the label `blurry`: CLIP, YOLO and the assistant still work on soft frames, and OCR keeps whichever reading is more confident (D-077).

Examples (synthetic fixtures, `fixtures/out/` regenerated by `check_fixtures.py enhance`):

| Case                          | Before                        | After                        | Metric                  |
| ----------------------------- | ----------------------------- | ---------------------------- | ----------------------- |
| dark (`dark.jpg`)             | ![](img/dark_before.jpg)      | ![](img/dark_after.jpg)      | brightness 28.0 → 109.9 |
| slight blur (`mild_blur.jpg`) | ![](img/mild_blur_before.jpg) | ![](img/mild_blur_after.jpg) | sharpness 44.3 → 85.9   |

### OCR with a text gate

Tesseract takes hundreds of milliseconds and invents garbage on frames without text. So first a cheap test: outline everything (morphological gradient), smear it horizontally so the letters of a word fuse into one wide rectangle, and count rectangles shaped like text lines (at least 1.3 times wider than tall). Fewer than 2 → skip OCR. **Shapes inside shapes count too** (P9-T11, D-086): a printed sign is text inside the outline of its sheet, and the first version looked only at the outermost shapes, so on the real phone frames it saw the sheet and never the words (EXIT, ROOM 12). Now every shape is listed with its depth and only the inner edges of holes are skipped (textures are full of holes).
When there is text, **each line is cut out and read separately**: inside the crop an automatic threshold (Otsu) splits text from background, and because text is the minority colour in a crop we make it black-on-white (this handles white text on a green sign). Reading the whole frame at once failed on exactly such a sign; per-line crops fixed it. Words with Tesseract confidence below 70 are discarded (50 until D-086: on the real frames right words scored 78–96 and stray marks mostly 50–70); words are returned in reading order.

### Objects (YOLO nano) and meaning vectors (CLIP)

YOLOv8 nano finds objects among 80 everyday classes (person, bus, chair…); detections under 0.35 confidence are dropped (we prefer to miss than to invent). CLIP maps pictures and text into the same 512-number space; we normalise vectors to length 1, so similarity = dot product. English CLIP only understands English, so for text we use the **multilingual** student model whose French sentences land at the same place as the English ones.

### Pre-processing showcase — does repair help OCR? (P8-T04, D-076)

`python -m app.showcase` takes the two sign fixtures (known text: "EXIT PUSH TO OPEN", "SORTIE DE
SECOURS à é") and spoils each one 8 ways: darker (×0.35, ×0.20, ×0.12), blurrier (σ 1.0, 1.5),
dark + blur, dark + sensor noise, all three. Fixed numbers and a fixed random seed, so every run
is the same. Each of the 16 images is read by OCR **as it is** and **after `enhance()`**, exactly
as the pipeline would (the text gate included, so a frame whose text is not even found scores
CER 1.0). The error is the **character error rate**: letters to insert, delete or change to get
the right text, divided by its length (0 = perfect). `check_fixtures.py showcase` fails unless the
mean CER of what the pipeline reads is lower than before and no image is read worse.

**What the first run showed (P8 final test, D-077).** Repair **alone** made OCR worse: mean CER
0.129 → **0.365** (2 better, 5 worse). Two reasons, both visible in the table: (1) OCR already
gives each text line its own black/white split (Otsu), so plain darkness costs it almost nothing;
(2) gamma + CLAHE also lift the **sensor noise**, and on the noisy frames the text gate then finds
no letter-shaped blobs at all (CER 1.0). So since D-077, when a frame was repaired, OCR reads
**both** the original and the repaired frame and keeps the reading with the higher Tesseract mean
confidence (`read_best()` in `app/ocr.py`; recorded as `enhancement.ocr_source`). That uses no
right answer, only Tesseract's own confidence. Result: mean CER 0.129 → **0.109**, 1 better,
14 the same, **0 worse**. The cost is one extra OCR (~0.35–1 s), only on repaired frames.

| sign | degradation             | repair applied      | CER before | CER repaired only | CER pipeline    |
| ---- | ----------------------- | ------------------- | ---------- | ----------------- | --------------- |
| EN   | dark_35                 | gamma+clahe         | 0.00       | 0.00              | 0.00 (original) |
| EN   | dark_20                 | gamma+clahe         | 0.00       | 0.00              | 0.00 (original) |
| EN   | dark_12                 | gamma+clahe         | 0.29       | 0.00              | 0.00 (repaired) |
| EN   | blur_10                 | unsharp             | 0.00       | 0.00              | 0.00 (original) |
| EN   | blur_15                 | unsharp             | 0.00       | 0.00              | 0.00 (original) |
| EN   | dark_25_blur_10         | gamma+clahe+unsharp | 0.00       | 0.00              | 0.00 (original) |
| EN   | dark_20_noise_4         | gamma+clahe         | 0.00       | 1.00              | 0.00 (original) |
| EN   | dark_30_blur_08_noise_3 | gamma+clahe         | 0.12       | 1.00              | 0.12 (original) |
| FR   | dark_35                 | gamma+clahe         | 0.19       | 0.19              | 0.19 (repaired) |
| FR   | dark_20                 | gamma+clahe         | 0.19       | 0.14              | 0.19 (original) |
| FR   | dark_12                 | gamma+clahe         | 0.19       | 0.19              | 0.19 (repaired) |
| FR   | blur_10                 | unsharp             | 0.19       | 0.19              | 0.19 (repaired) |
| FR   | blur_15                 | unsharp             | 0.19       | 0.19              | 0.19 (original) |
| FR   | dark_25_blur_10         | gamma+clahe+unsharp | 0.19       | 0.57              | 0.19 (original) |
| FR   | dark_20_noise_4         | gamma+clahe         | 0.19       | 1.00              | 0.19 (original) |
| FR   | dark_30_blur_08_noise_3 | gamma+clahe         | 0.19       | 1.00              | 0.19 (original) |

Summary (`docs/services/preprocessing-showcase.json`, re-run after D-078): 16 images, all 16
compared (blur σ 1.5 on the English sign used to be dropped as unrecoverable; since D-078 blur alone
never drops a frame, and OCR reads it perfectly), mean CER before 0.121, repaired only 0.342,
pipeline 0.102, 0 worse. (Before D-078: 15 compared, 0.129 / 0.365 / 0.109.) The French sign's 0.19 floor is the accents "à é", which OCR does not read on this
sign. One honest miss: on French `dark_20` the repaired reading was slightly better (0.14) but
Tesseract was more confident about the original, so the pipeline kept 0.19.

| Case                    | Spoiled (before)                                           | Repaired                                                  | What OCR kept                                        |
| ----------------------- | ---------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------- |
| very dark, EN `dark_12` | —                                                          | —                                                         | repaired: CER 0.29 → 0.00                            |
| dark ×0.20, EN          | ![](img/showcase/sharp_text_en_dark_20_before.jpg)         | ![](img/showcase/sharp_text_en_dark_20_after.jpg)         | original (both perfect)                              |
| dark + noise, EN        | ![](img/showcase/sharp_text_en_dark_20_noise_4_before.jpg) | ![](img/showcase/sharp_text_en_dark_20_noise_4_after.jpg) | original: repaired alone reads nothing (noise grain) |
| dark + blur, FR         | ![](img/showcase/sharp_text_fr_dark_25_blur_10_before.jpg) | ![](img/showcase/sharp_text_fr_dark_25_blur_10_after.jpg) | original: repaired alone 0.57 (double reading)       |
| blur σ 1.5, FR          | ![](img/showcase/sharp_text_fr_blur_15_before.jpg)         | ![](img/showcase/sharp_text_fr_blur_15_after.jpg)         | original (same text)                                 |

### Hazard scores — CLIP zero-shot (P8-T01, D-075)

At startup `app/hazards.py` turns a few English sentences per kind ("a photo of a closed door",
"a staircase going down", "a chair in the middle of a corridor") plus neutral sentences ("a photo
of an empty hallway", "a photo of a plain wall"…) into CLIP vectors, using the **image model's own
text encoder** (trained together with the image encoder, so better for this than the multilingual
one). For each kept frame it takes the dot product of the frame's vector with every sentence,
multiplies by 100 (CLIP's temperature) and applies a softmax, so all sentences share 100 %. A
kind's score is the sum of its sentences' shares. It is **"likely"** when the score passes
`HAZARD_THRESHOLDS[kind]`. An obstacle only counts when a YOLO box crosses the middle third of the
picture and covers ≥ 8 % of it. The API decides whether to speak (confirmation, cooldown), see
`docs/services/streaming.md`.

**Measured on the real capture (P9-T11, D-090, `app/evalhazards.py`).** Closed door at 0.9: 16 of
17 door frames, and 6 false alarms out of 57, all on white wardrobe doors (0.91–0.97, as high as
real doors): no threshold separates them, and extra "wardrobe" sentences broke the glass balcony
door and a stairs photo, so the thresholds stay. Obstacle at 0.35: 3 of 9 frames, 0 false alarms;
the misses are YOLO nano not finding the chair under a paper sheet or the backpack.

```mermaid
flowchart LR
  F[kept frame] --> E[CLIP image vector<br/>already computed]
  F --> Y[YOLO boxes<br/>already computed]
  P[sentences<br/>3 per kind + 8 neutral<br/>encoded once at startup] --> D
  E --> D[dot products x 100]
  D --> S[softmax: shares add up to 1]
  S --> K[score per kind = sum of its shares]
  Y --> C{box in the middle third<br/>and >= 8 % of the frame?}
  C -- no --> O[obstacle score = 0]
  K --> L[likely = score >= threshold]
  O --> L
  L --> A[API: hazardAlerts.js<br/>confirmation, cooldown, gap]
```

## Thresholds (calibrated on the fixtures — recheck in Phase 9 with real footage)

| Constant                                | Value            | Measured examples                                                                                                                                                                  |
| --------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BLURRY_BELOW` (sharpness)              | 100              | sharp scenes 375–2054; blur σ=1 → 44; σ=7 → 1.7                                                                                                                                    |
| `DARK_BELOW` (mean gray)                | 60               | normal 111–145; dark.jpg 28; very_dark.jpg 3.9                                                                                                                                     |
| `LOW_CONTRAST_BELOW`                    | 25               | normal 40–83; dark.jpg 9.3                                                                                                                                                         |
| `CLIPPED_ABOVE`                         | 40 % of pixels   | very_dark.jpg 96 %                                                                                                                                                                 |
| `DUPLICATE_DISTANCE` (bits of 64)       | 8                | duplicate 0; different scenes 28–38                                                                                                                                                |
| `HOPELESS_BRIGHTNESS`                   | 12               | dark 28 (repairable), very_dark 3.9 (hopeless). The old `HOPELESS_SHARPNESS` (20) was removed in D-078: a sharp iPhone frame of a plain door scored 8                              |
| `MIN_TEXT_BLOBS`                        | 2                | EN sign 4, FR sign 3, china 1 (a busy bus photo scores 14: the gate is cheap and errs towards running OCR). Since D-086 (nested shapes) flower passes the gate, but yields no text |
| `MIN_BLOB_ASPECT`                       | 1.3              | was 1.5; "12" on a sign is about 1.4 (D-086)                                                                                                                                       |
| `MIN_WORD_CONFIDENCE`                   | 70               | was 50; real frames: right words 78–96 (one 58), stray marks 50–95, mostly below 70 (D-086)                                                                                        |
| YOLO `MIN_CONFIDENCE`                   | 0.35             |                                                                                                                                                                                    |
| `HAZARD_THRESHOLDS["closed_door"]` (P8) | 0.9              | doors head-on 1.00; corridors with doors along the side walls 0.70–0.72 (must stay quiet); other hallways ≤ 0.06                                                                   |
| `HAZARD_THRESHOLDS["stairs"]` (P8)      | 0.5              | stairs 0.61–1.00; everything else ≤ 0.02                                                                                                                                           |
| `HAZARD_THRESHOLDS["obstacle"]` (P8)    | 0.35             | obstacles 0.39–0.83 (bicycles 0.39); hallways 0 (no object in the centre)                                                                                                          |
| `MIN_OBSTACLE_AREA` (P8)                | 8 % of the frame |                                                                                                                                                                                    |

## Inputs, outputs, config

- `POST /analyze` — multipart form: `image` (JPEG/PNG, ≤ 10 MB), optional `recent_hashes` (JSON list of ≤ 20 hex hashes of recently kept frames). Returns `AnalyzeResponse` (see `app/schemas.py`; interactive docs at `http://localhost:8100/docs`): `keep`, `drop_reason` (`unrecoverable` | `duplicate` | null), `phash`, `nearest_distance`, `quality`, `enhancement`, `ocr`, `objects`, `embedding` (512 floats), `timings_ms`.
- `POST /embed-text` — JSON `{ "text": "une fleur" }` → `{ "embedding": [512 floats] }`.
- `GET /health` — answers once the models are loaded.
- Model weights are cached in the Docker volume `models` (`/root/.cache`): YOLO ~6 MB, CLIP ~0.9 GB total. The first start downloads them.
- Container limits: 4 CPUs, 6 GB RAM (`docker-compose.yml`).

## How to run and check it

```bash
make up                                   # starts everything (vision loads models first)
make verify PHASE=1                       # lint + all fixture checks, exit code 0 = pass
docker compose exec -T vision python check_fixtures.py quality ocr   # run some sections
docker compose exec -T vision python -m app.cli analyze fixtures/sharp_text_fr.jpg
docker compose exec -T vision python -m app.benchmark --runs 20
```

## Latency (measured inside Docker on the M3 Mac)

Measured with `python -m app.benchmark --runs 20` inside the vision container (4 CPUs, CPU-only torch, Docker Desktop on the M3 Mac, 2026-10-22). Each image is sent with an empty history, after one warm-up call. Cells are **p50 / p95 in milliseconds** (p50 = the typical call; p95 = 19 of 20 calls were faster than this). "-" = the stage did not run.

| image             | verdict                 | quality | enhance | dedupe | ocr        | detect    | embed     | total       |
| ----------------- | ----------------------- | ------- | ------- | ------ | ---------- | --------- | --------- | ----------- |
| sharp_text_en.jpg | kept                    | 1 / 2   | -       | 0 / 0  | 484 / 636  | 108 / 166 | 134 / 188 | 740 / 935   |
| sharp_text_fr.jpg | kept                    | 1 / 2   | -       | 0 / 0  | 348 / 415  | 106 / 170 | 136 / 193 | 613 / 676   |
| bus.jpg           | kept                    | 8 / 9   | -       | 3 / 4  | 980 / 1167 | 102 / 157 | 130 / 153 | 1217 / 1436 |
| flower.jpg        | kept                    | 1 / 1   | -       | 1 / 1  | 0 / 1      | 87 / 105  | 119 / 134 | 210 / 235   |
| dark.jpg          | kept                    | 1 / 1   | 4 / 4   | 0 / 0  | 409 / 458  | 95 / 123  | 118 / 141 | 632 / 705   |
| blurry.jpg        | dropped (unrecoverable) | 1 / 1   | -       | -      | -          | -         | -         | 1 / 1       |
| very_dark.jpg     | dropped (unrecoverable) | 1 / 1   | -       | -      | -          | -         | -         | 1 / 1       |

What the numbers say:

- **Rejected frames are almost free (~1 ms)**: an almost-black frame never reaches OCR, YOLO or CLIP. (This table is from 2026-10-22; since D-078 `blurry.jpg` is kept and costs like a normal frame.) That is the cooling design (D-016) measured. Duplicates cost the same (quality + hash only).
- **OCR is the biggest cost** when it runs (350–980 ms), because Tesseract reads each text line separately. The text gate is why `flower.jpg` spends 0 ms there. A busy scene such as `bus.jpg` passes the gate (it has many text-like shapes) and costs the most (p50 1.2 s); a later optimisation could cap OCR regions lower or skip it in eco mode.
- **YOLO ≈ 90–110 ms and CLIP ≈ 120–135 ms** per kept frame, fairly constant.
- At the planned ~1 frame per second, a kept frame (≤ ~1.4 s at p95 on the worst fixture, ~0.7 s for a sign) can take longer than the sampling interval. The Phase 3 sampler therefore drops frames while the vision service is busy (P3-T04) rather than queueing them.
- Idle memory of the vision server with all models loaded: ~573 MiB (limit 6 GB).
- These are fixture images (640×480 or one 810×1080 photo). Phase 9 repeats the measurement end to end with real phone frames.

## Known limits

- The fixtures are synthetic (generated), so thresholds are a starting point; Phase 9 re-measures them on real phone footage.
- The text gate is shape-based and cheap: it can run OCR on busy scenes that have no text (wasted time, not wrong answers, because low-confidence words are dropped).
- YOLO nano is fast but misses small or unusual objects; the assistant must say "I'm not sure" when evidence is weak (Phase 6).

# Session log

Append a new entry at the bottom at the end of every session (newest last). Keep each entry short: what changed, what is verified, what is next, blockers.

---

## 2026-10-22 — Session 1 (planning + Phase 0 scaffold)

- Read the brief (`Project Multimedia Database and Image Processing 2026 - 2027.pdf`), brainstormed stack with the user, wrote and got approval for the master plan (`docs/PLAN.md`).
- Created tracking docs: `CLAUDE.md`, `docs/PROGRESS.md`, `docs/DECISIONS.md`, `docs/SESSION_LOG.md`, `docs/DEFENSE.md`, `docs/services/_TEMPLATE.md`.
- Scaffolded Phase 0 files (see PROGRESS for exact status).
- Next: see "Next up" in `docs/PROGRESS.md`.

## 2026-10-22 — Session 1 (continued): Phase 0 finished

- Built all images (slow network) and ran `make up`: postgres (pgvector 0.x enabled), mediamtx v1.21.2, vision, api, web all healthy; idle CPU ~0%.
- `make verify PHASE=0` passes (ESLint, ruff, compose config, health of every service).
- Fixed: MediaMTX check used its control API, which returns 401 to non-localhost callers; `verify.sh` now probes the WebRTC port instead.
- P0-T03 done: private repo https://github.com/Adham-Kiwan/BlindAssistApp created with `gh`; `main` and tag `phase-0` pushed.
- Next: Phase 1, P1-T01 (see `docs/PROGRESS.md`).

## 2026-10-22/23 — Session 2: Phase 1 (vision core)

- Logged D-018 (CLI is `python -m app.cli`), D-019 (YOLOv8n + sentence-transformers CLIP, models in a Docker volume), D-020 (vision service is stateless; caller passes `recent_hashes`).
- Built `services/vision`: `quality.py`, `dedupe.py` (own pHash, hex strings), `enhance.py`, `ocr.py` (text gate + per-line Tesseract eng+fra), `detect.py` (YOLOv8n), `embed.py` (CLIP image + multilingual text), `pipeline.py`, `schemas.py`, `main.py` (`/analyze`, `/embed-text`, `/health`), `cli.py`, `benchmark.py`; synthetic fixtures + `fixtures/expected.json`; `check_fixtures.py`; `verify_phase_1` in `scripts/verify.sh`.
- Two real bugs found by the fixture checks and fixed: (1) dark frames were labelled "blurry" because the Laplacian variance scales with contrast → sharpness is now measured after normalising contrast; (2) Tesseract read nothing on a white-on-green sign over a light wall → OCR now crops each text line and binarises inside the crop (Otsu, text made black).
- Dropped the cheaper-looking idea of OCR on the whole frame; the text gate also gives reading order (top-to-bottom).
- Measured (docker, p50 / p95): kept frames 210–1217 ms total (OCR dominates, 350–980 ms), rejected frames ~1 ms; server idle memory ~573 MiB. Full table in `docs/services/vision.md`.
- Pinned Python deps in `requirements.txt` and torch in the Dockerfile → this forces a full image rebuild (~25 min on the slow network); the first model download was ~0.9 GB (CLIP) and took ~1 h.
- Docs: `docs/services/vision.md` (diagrams, walkthrough, algorithms, thresholds, latency), vision Q&A in `docs/DEFENSE.md`.
- Next: Phase 2 (database & search), starting at P2-T01. Needs the Phase 1 `/analyze` response shape (`docs/services/vision.md` → Inputs, outputs).

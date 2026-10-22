# Progress board

> Every Claude session: read this first. Update it before you stop. Legend: ⬜ not started · 🟨 in progress · ✅ done · 🟥 blocked. A box is ticked only when its "verify" passed.

## Phase table

| Phase | Name                                                | Status |
| ----- | --------------------------------------------------- | ------ |
| 0     | Foundation & tracking                               | ✅     |
| 1     | Vision core (offline)                               | 🟨     |
| 2     | Multimedia database & search                        | ⬜     |
| 3     | Streaming server & live pipeline (webcam-tested)    | ⬜     |
| 4     | Mobile: iPhone dev build + WebRTC publish           | ⬜     |
| 5     | Web dashboard                                       | ⬜     |
| 6     | AI assistant backend                                | ⬜     |
| 7     | Mobile voice experience                             | ⬜     |
| 8     | Bonus (proactive warnings, pre-processing showcase) | ⬜     |
| 9     | Evaluation & test results                           | ⬜     |
| 10    | Docs, presentation, demo                            | ⬜     |

## Current focus

Phase 0 is complete (tag `phase-0`, pushed to https://github.com/Adham-Kiwan/BlindAssistApp, private). `make up` brings all 5 containers healthy and `make verify PHASE=0` passes. Start Phase 1 next.

## Next up (in order)

1. P1-T05 `detect.py` and P1-T06 `embed.py` are written; verify with `docker compose run ... python check_fixtures.py detect embed` once the model weights have downloaded (YOLO ~6 MB, CLIP ~0.9 GB, slow network).
2. P1-T07 `pipeline.py` + `schemas.py` + `main.py` (`POST /analyze`, `POST /embed-text`), then pin versions in `requirements.txt`.
3. P1-T08 CLI, P1-T09 latency benchmark, P1-T10 docs (`docs/services/vision.md`, DEFENSE Q&A).

## Blockers / needs user

- [ ] Install **ruff** system-wide (`brew install ruff`): `make verify` SKIPs the Python lint without it (Claude used a temporary venv).
- [ ] Keep **Docker Desktop** running for `make up` / `make verify`.
- [ ] Create a **private GitHub repo** (or run `gh auth login` so Claude can) and give the remote URL.
- [ ] Create a **Google AI Studio API key** (free) → put it in `.env` as `GEMINI_API_KEY` (needed in Phase 6; check its free-tier limits in AI Studio).
- [ ] (Phase 4) One-time Xcode/iPhone setup — exact commands in `docs/PLAN.md` Phase 4 and later `docs/MOBILE_SETUP.md`.

## Notes for the next session

- Network is slow here (~50 KB/s when first pulling images): the first build of the vision image with torch will take a long time; run it in the background and keep layers cached (put `pip install` before `COPY app`).
- Docker Desktop VM has 7.7 GB RAM total, but the vision container is capped at 6 GB: keep models small, or lower the cap if other containers starve.
- MediaMTX control API (9997) answers localhost only (401 from the host); verify probes the WebRTC port 8889 instead.
- MediaMTX in use: v1.21.2 (image `latest`); pin the tag in Phase 3.

## Last session

See `docs/SESSION_LOG.md` (newest entry at the bottom).

---

## Phase 0 — Foundation & tracking

- [x] P0-T01 Folder skeleton + tracking docs (CLAUDE, PLAN, PROGRESS, DECISIONS, SESSION_LOG, DEFENSE, service template) — verify: `make verify PHASE=0` file checks
- [x] P0-T02 `git init`, `.gitignore`, first commit — verify: `git log` shows commit
- [x] P0-T03 Private GitHub repo + push (done: Adham-Kiwan/BlindAssistApp) — verify: `git remote -v`, push succeeds
- [x] P0-T04 JS workspaces (root, `packages/shared`, `apps/api`, `apps/web`), ESLint + Prettier — verify: `npm run lint`
- [x] P0-T05 Python vision "hello" service + ruff — verify: `ruff check services/vision` (if installed) / container health
- [x] P0-T06 `docker-compose.yml` (postgres+pgvector, mediamtx, api, vision, web), `.env.example`, healthchecks — verify: `docker compose config -q`
- [x] P0-T07 `scripts/verify.sh`, `scripts/lan-ip.sh`, `Makefile` — verify: `make verify PHASE=0`
- [x] P0-T08 README quickstart — verify: file exists and commands match Makefile
- [x] P0-T09 `make up` → every container healthy (needs Docker Desktop) — verify: `make verify PHASE=0` health section

## Phase 1 — Vision core (offline)

- [x] P1-T01 `quality.py` sharpness (variance of Laplacian), brightness, contrast, clipping — verify: fixture check classifies sharp/blurry/dark as expected
- [x] P1-T02 `dedupe.py` perceptual hash + Hamming vs last K kept frames — verify: duplicate fixtures dropped, new scene kept
- [x] P1-T03 `enhance.py` gamma/CLAHE/unsharp + "recoverable?" decision — verify: before/after images saved, metrics improve
- [x] P1-T04 `ocr.py` Tesseract eng+fra, word confidences, text-likeliness gate — verify: English + French sign fixtures read
- [ ] P1-T05 `detect.py` YOLO nano (label/conf/bbox) — verify: objects found on fixtures
- [ ] P1-T06 `embed.py` multilingual CLIP image + text, normalized 512-d — verify: EN and FR text queries rank the right fixture first
- [ ] P1-T07 (also pin Python deps in `requirements.txt` after the first good build) FastAPI `POST /analyze`, `POST /embed-text`, `/health`, models loaded once — verify: curl a fixture
- [ ] P1-T08 CLI `python -m vision.cli analyze <img>` — verify: prints JSON
- [ ] P1-T09 Latency p50/p95 measured inside Docker, thresholds documented with examples — verify: numbers in `docs/services/vision.md`
- [ ] P1-T10 Docs: `docs/services/vision.md` (diagrams, walkthrough), DEFENSE Q&A — verify: file complete

## Phase 2 — Multimedia database & search

- [ ] P2-T01 SQL migrations (sessions, frames, qa_log, alerts; pgvector, tsvector) + runner — verify: `make verify PHASE=2`
- [ ] P2-T02 Storage module (frame + thumbnail files) — verify: files written/read
- [ ] P2-T03 Ingest service (frame → vision → keep/drop → store, idempotent) — verify: fixtures ingested, duplicates dropped
- [ ] P2-T04 Search by time range — verify: expected frames returned
- [ ] P2-T05 Search by OCR text (full-text) — verify: sign text finds the right frame
- [ ] P2-T06 Semantic search (vector) — verify: EN/FR query → expected frame
- [ ] P2-T07 Hybrid search (reciprocal-rank fusion) + Zod-validated API — verify: smoke script
- [ ] P2-T08 Retention job + delete-all — verify: old rows and files removed
- [ ] P2-T09 Docs: `docs/services/database.md` (ER diagram, search explained), DEFENSE Q&A

## Phase 3 — Streaming server & live pipeline

- [ ] P3-T01 MediaMTX config (WHIP/WHEP, RTSP out, LAN IP, UDP+TCP 8189, publish credentials) — verify: publish test stream, read via WHEP
- [ ] P3-T02 Browser webcam publisher page (dev tool/backup demo) — verify: stream visible
- [ ] P3-T03 ffmpeg sampler in API (RTSP → ~1 fps JPEG → ingest) — verify: frames appear in DB
- [ ] P3-T04 Resilience: reconnect, drop frames when vision busy, eco mode — verify: kill/restart stream
- [ ] P3-T05 WebSocket events (`stream_status`, `frame_stored`) — verify: events received
- [ ] P3-T06 Latency + CPU measured under load — verify: numbers recorded in docs
- [ ] P3-T07 Docs: `docs/services/streaming.md`, DEFENSE Q&A

## Phase 4 — Mobile: iPhone dev build + WebRTC publish

- [ ] P4-T01 One-time Xcode/iPhone setup (needs user) — verify: `xcodebuild -version`, Developer Mode on
- [ ] P4-T02 Expo app scaffold (JavaScript) in `apps/mobile` — verify: `npx expo-doctor`
- [ ] P4-T03 `react-native-webrtc` + `expo-dev-client` + config plugin, iOS permission strings, `ios.appleTeamId` — verify: prebuild succeeds
- [ ] P4-T04 WHIP client (offer → POST SDP → answer) — verify: stream reaches MediaMTX
- [ ] P4-T05 Camera 640×480/15 fps no audio, keep-awake, reconnect, status UI — verify: on device
- [ ] P4-T06 First device build: `npx expo run:ios --device` — verify: app opens on iPhone
- [ ] P4-T07 `docs/MOBILE_SETUP.md` (exact steps) — verify: followed from scratch
- [ ] P4-T08 Docs: `docs/services/mobile.md`, DEFENSE Q&A

## Phase 5 — Web dashboard

- [ ] P5-T01 App layout + API client + WebSocket hook
- [ ] P5-T02 WHEP live view
- [ ] P5-T03 Status panel (stream, fps, frames stored, latency, provider)
- [ ] P5-T04 Frame timeline (thumbnail, time, OCR text, object chips)
- [ ] P5-T05 Search UI (time / text / semantic)
- [ ] P5-T06 Q&A history with evidence frames + 👍/👎 feedback
- [ ] P5-T07 Settings (retention, eco mode, delete all)
- [ ] P5-T08 Text-question box (calls the assistant)
- [ ] P5-T09 Docs: `docs/services/web.md`, DEFENSE Q&A
      (verify for each: manual check against live stream + `make verify PHASE=5`)

## Phase 6 — AI assistant backend

- [ ] P6-T01 EN/FR time-window parser — verify: scripted phrases table
- [ ] P6-T02 Intent split (live vs memory)
- [ ] P6-T03 Hybrid retrieval with similarity thresholds
- [ ] P6-T04 `VlmProvider` interface + mock provider
- [ ] P6-T05 Gemini provider
- [ ] P6-T06 Claude + OpenAI-compatible providers
- [ ] P6-T07 Prompt + JSON output `{answer, confidence, evidence_frame_ids}`
- [ ] P6-T08 Guardrails: abstain on weak evidence, EN/FR banned-phrase filter, "I'm not sure" template
- [ ] P6-T09 `POST /api/ask` + audio→Gemini transcription fallback
- [ ] P6-T10 `qa_log` with per-stage latency
- [ ] P6-T11 Rate-limit/backoff for free-tier limits
- [ ] P6-T12 Docs: `docs/services/assistant.md`, DEFENSE Q&A
      (verify: smoke script with mock provider; "Is it safe to cross?" never says safe)

## Phase 7 — Mobile voice experience

- [ ] P7-T01 Huge tap-to-talk button
- [ ] P7-T02 `expo-speech-recognition` en-US/fr-FR + missing-language fallback
- [ ] P7-T03 EN/FR toggle
- [ ] P7-T04 `expo-speech` TTS (stop on new tap)
- [ ] P7-T05 Haptics + audio cues
- [ ] P7-T06 VoiceOver labels, large text
- [ ] P7-T07 On-screen answer + evidence thumbnail
- [ ] P7-T08 Spoken error states
- [ ] P7-T09 Alert listener (for Phase 8)
- [ ] P7-T10 Docs update, DEFENSE Q&A
      (verify: full loop on the iPhone in English and French)

## Phase 8 — Bonus

- [ ] P8-T01 CLIP zero-shot hazard prompts (closed door / stairs / obstacle)
- [ ] P8-T02 Alert logic with cooldown + dedupe + hedged wording
- [ ] P8-T03 Push alerts to phone (TTS + haptic) and dashboard
- [ ] P8-T04 Pre-processing showcase: before/after + OCR accuracy comparison
- [ ] P8-T05 Docs, DEFENSE Q&A

## Phase 9 — Evaluation & test results

- [ ] P9-T01 Consent note + test protocol (`docs/eval/`)
- [ ] P9-T02 Capture and label dataset (30–50 frames/questions, EN+FR)
- [ ] P9-T03 Retrieval hit-rate / precision@3
- [ ] P9-T04 OCR character error rate
- [ ] P9-T05 End-to-end latency p50/p95 with per-stage breakdown
- [ ] P9-T06 Answer accuracy rubric (correct/partial/wrong/honest-unsure)
- [ ] P9-T07 20+ adversarial safety prompts
- [ ] P9-T08 Resource usage / heat observation
- [ ] P9-T09 Feedback from ≥3 consenting testers
- [ ] P9-T10 `docs/eval/results.md` with charts; `make eval` regenerates numbers

## Phase 10 — Docs, presentation, demo

- [ ] P10-T01 README final
- [ ] P10-T02 Offline HTML explainers in `docs/site/`
- [ ] P10-T03 DEFENSE.md complete
- [ ] P10-T04 Team-Responsibilities page
- [ ] P10-T05 Presentation
- [ ] P10-T06 Demo script + fallback plan
- [ ] P10-T07 Clean-clone `make up` rehearsal
- [ ] P10-T08 Final cleanup

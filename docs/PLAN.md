# BlindAssist — Master Plan (AI voice assistant with eyes)

## Context

University project (Multimedia Database & Image Processing, Fall 2026/27), solo, ~3 weeks of batch work.
A phone camera streams live video; the user asks by voice ("What's in front of me?", "What was written on the door I just passed?"); the system answers aloud, using only what the camera saw, in English or French. The system also keeps a searchable multimedia memory (frames + OCR text + objects + time).
Hard rules from the brief: never say "safe"; admit uncertainty; no face recognition; keep only what is needed and delete old frames; test only with consenting people.
Deliverables: Git repo + README, short presentation, test results (speed, search quality, answer accuracy, feedback), live demo, team-responsibilities page.
Bonus: proactive warnings (e.g. closed door ahead); pre-processing of blurry/dark frames.

## Decisions already made (log them in docs/DECISIONS.md at Phase 0)

| Area               | Decision                                                                                                                                                                                                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Streaming          | **WebRTC only** (WHIP ingest into **MediaMTX** in Docker; WHEP playback on dashboard; ffmpeg samples frames from MediaMTX RTSP output). No WebSocket-frame path.                                                                                                                                                                 |
| Language (JS apps) | **JavaScript (ES modules) everywhere on the Node/React side — no TypeScript.** Types are documented with JSDoc; Zod schemas validate data at every boundary at runtime. Python only for the vision service.                                                                                                                      |
| Testing            | **No unit-test suites.** Each phase is checked by scripted smoke checks (`make verify`), the manual end-to-end loop, and the Phase 9 evaluation. A mock AI provider keeps those checks free and repeatable.                                                                                                                      |
| Mobile             | **Expo (dev build, not Expo Go) + React Native (JavaScript)**, `react-native-webrtc`, `expo-dev-client`. Built from terminal with local Xcode; code only in VS Code. iPhone 11, free Apple ID.                                                                                                                                   |
| Backend            | **Express (JavaScript)** (API, orchestration, WebSocket events, ffmpeg sampler, assistant logic).                                                                                                                                                                                                                                |
| Vision             | **Python FastAPI** internal service: OpenCV quality/dedupe/enhance, Tesseract OCR (eng+fra), YOLO-nano detection, multilingual CLIP embeddings.                                                                                                                                                                                  |
| Database           | **PostgreSQL + pgvector**; frames on a Docker volume. Plain SQL migrations + `pg` (explainable, no ORM magic).                                                                                                                                                                                                                   |
| Web                | React + Vite (JavaScript) dashboard.                                                                                                                                                                                                                                                                                             |
| Languages          | **English + French only.**                                                                                                                                                                                                                                                                                                       |
| STT                | **On-device on iPhone** (`expo-speech-recognition`, en-US/fr-FR). Fallback: send audio to Gemini for transcription. **No local Whisper** (keeps the Mac cool).                                                                                                                                                                   |
| TTS                | `expo-speech` on the phone.                                                                                                                                                                                                                                                                                                      |
| VLM / answer       | `VlmProvider` interface; **default Gemini Flash free tier**; pluggable Claude Haiku 5.5 (`claude-haiku-5-5`), any OpenAI-compatible endpoint (Ollama / self-hosted vLLM), and a deterministic **mock** provider for tests. Chosen by `.env`. "Using this Claude chat as the runtime" is not possible (needs a separate API key). |
| Retrieval          | Multilingual CLIP text encoder (handles French queries, no extra LLM call) + Postgres full-text on OCR + recency, merged with reciprocal-rank fusion. Rule-based EN/FR time-window parser. One VLM call per question.                                                                                                            |
| Voice UX           | One huge tap-to-talk button, spoken + haptic cues, EN/FR toggle, VoiceOver labels.                                                                                                                                                                                                                                               |
| Demo               | Laptop (Docker) + iPhone on the same Wi-Fi/hotspot.                                                                                                                                                                                                                                                                              |
| Git                | Private GitHub repo; commit at the end of every task, tag at the end of every phase.                                                                                                                                                                                                                                             |
| Node               | Pin **Node 22 LTS** via `.nvmrc` (host currently has Node 23, non-LTS; RN/Expo tooling prefers LTS). Docker images use node:22.                                                                                                                                                                                                  |
| Bonus              | Both, in a late phase, only after the core works.                                                                                                                                                                                                                                                                                |

## Architecture

```
iPhone (Expo dev build)
  camera --WebRTC/WHIP--> MediaMTX --WHEP--> Web dashboard (live view)
  mic --on-device STT--> text question --HTTPS--> Express API <--WebSocket events--> dashboard / phone
                              MediaMTX --RTSP--> ffmpeg sampler (inside API, ~1 fps)
                                   |
                         quality/novelty gate  --> Vision service (FastAPI)
                                   |                 OCR · YOLO · CLIP · enhance
                                   v
                       PostgreSQL + pgvector + frame files
                                   ^
   question --> time parser + hybrid retrieval --> VlmProvider --> guardrails --> answer text --> expo-speech
```

Cooling design: sample ~1 fps; cheap checks (sharpness, brightness, perceptual hash) drop frames before any ML; YOLO/CLIP only on kept frames; OCR only when a frame looks text-like; no stream = zero load; Docker CPU/memory caps on the vision container; an "eco mode" lowers the sample rate.

## Repo layout (created in Phase 0)

```
BlindAssistApp/
  CLAUDE.md                  # session protocol (every Claude session reads this first)
  README.md  .env.example  .nvmrc  Makefile  docker-compose.yml
  docs/ PLAN.md  PROGRESS.md  DECISIONS.md  SESSION_LOG.md  DEFENSE.md
        services/<service>.md   # Mermaid diagrams + file-by-file walkthrough per service
        site/                   # self-contained HTML explainers (work offline at the demo)
        eval/                   # test protocol + results
  apps/api  apps/web  apps/mobile
  packages/shared            # Zod schemas (JS + JSDoc) shared by api/web/mobile
  services/vision            # Python
  infra/mediamtx  infra/postgres
  scripts/ (verify.sh, lan-ip.sh, seed, run_eval)
```

## Tracking system (how sessions hand off)

- `CLAUDE.md` tells every session: (1) read `docs/PROGRESS.md` → current phase section of `docs/PLAN.md` → `docs/DECISIONS.md`; (2) work on ONE task at a time; (3) before ending: run `make verify PHASE=n` (lint + smoke checks), tick tasks in PROGRESS.md, append a SESSION_LOG entry (what changed, what is next, blockers), commit.
- `PROGRESS.md`: phase table (⬜ not started / 🟨 in progress / ✅ done / 🟥 blocked), task list with IDs (`P2-T03`) each with its "verified by" command, a "Next up" ordered list of 3 items, "Blockers / needs user" list, "Last session" summary.
- **Commit rule (D-025): the last step of every task is a commit** — verify → docs → PROGRESS → `git commit -m "<task ID>: …"`, even if the session goes on. No task or session ends with uncommitted work. Each phase ends with commit → tag `phase-N` → push `main` + tag.
- Rules: a task is done only when its acceptance check passes; new tech or changed decision → DECISIONS.md first; no code without its entry in `docs/services/<service>.md` and DEFENSE.md Q&A; tasks are sized to fit one working session so stopping between sessions is always safe.
- Bug-prevention (no unit tests): shared Zod contracts validating data at every boundary; ESLint + Prettier (JS) and ruff + type hints (Python); a fixture set of images/videos with expected results; a mock AI provider so smoke checks are free and repeatable; Docker healthchecks; `make verify` = lint + a scripted smoke check for that phase (e.g. ingest the fixtures, query, compare with expected output); never skip a failing check.
- Code style for explainability: small files, one job each, plain names, comment the "why", no clever abstractions, every algorithm has a short explanation in its service doc.

## Phases

Each task ends with: verify → docs → PROGRESS → **commit** (always the last step).
Each phase ends with: verify script green, docs updated (diagrams + walkthrough + DEFENSE Q&A), PROGRESS updated, **commit**, git tag `phase-N`, push `main` + tag.

### Phase 0 — Foundation & tracking

Tasks: git init + GitHub private repo + .gitignore; npm workspaces skeleton (JavaScript, ES modules), `.nvmrc`, ESLint/Prettier, Python ruff config; write CLAUDE.md, PLAN.md (this plan), PROGRESS.md, DECISIONS.md, SESSION_LOG.md, DEFENSE.md, service-doc template; docker-compose with postgres(pgvector), mediamtx, api, vision, web (each a health-checked "hello"); `.env.example`; `scripts/verify.sh`, `scripts/lan-ip.sh`; Makefile (`up`, `down`, `logs`, `test`, `verify`); README quickstart.
Accept: `make up` brings every container healthy; `make verify PHASE=0` passes.
User must do first: start Docker Desktop; create the private GitHub repo (or `gh auth login`); create a Google AI Studio API key.

### Phase 1 — Vision core (offline, no streaming yet)

Tasks: `quality.py` (variance-of-Laplacian sharpness, brightness, contrast, clipping); `dedupe.py` (perceptual hash + Hamming distance vs last K kept frames = "new"); `enhance.py` (gamma/CLAHE for dark, unsharp mask for mild blur, "recoverable?" decision) — also delivers the pre-processing bonus; `ocr.py` (Tesseract eng+fra, per-word confidence, text-likeliness gate); `detect.py` (YOLO nano, label/conf/bbox, no face recognition); `embed.py` (multilingual CLIP image + text, normalized 512-d); FastAPI `POST /analyze`, `POST /embed-text`, `/health`; models loaded once at startup; fixtures (sharp, blurry, dark, sign with text, duplicates, French sign); CLI `python -m vision.cli analyze <img>`.
Accept: scripted fixture check passes (blurry/dark/duplicate frames classified as expected, sign text read, objects found); /analyze p50/p95 latency measured inside Docker and recorded; thresholds documented with before/after examples.

### Phase 2 — Multimedia database & search

Tasks: SQL migrations (`sessions`, `frames` [captured_at, paths, sharpness, brightness, phash, enhanced, ocr_text, ocr_conf, objects jsonb, embedding vector(512), tsv], `qa_log`, `alerts`); storage module (frames + thumbnails); ingest service (frame → vision → keep/drop → store, idempotent); search API (by time range, OCR full-text, semantic vector, hybrid RRF) with Zod validation; retention job (`RETENTION_MINUTES`, deletes rows + files) + "delete all now"; ER diagram + search explanation doc.
Accept: seeded fixtures ingested through the API; time/text/semantic/hybrid queries return expected frames; retention removes rows and files; `verify 2` green.

### Phase 3 — Streaming server & live pipeline (tested with laptop webcam)

Tasks: MediaMTX config (WHIP ingest, WHEP playback, RTSP out, `webrtcAdditionalHosts` = LAN IP, UDP+TCP 8189, simple publish credentials from env); browser webcam publisher page (dev tool + backup demo source); ffmpeg sampler in API (RTSP → ~1 fps JPEG → ingest; reconnect; drop frames when vision is busy; eco mode); WebSocket events (`stream_status`, `frame_stored`); latency + CPU measurement under load.
Accept: webcam stream → frames land in DB with OCR/objects; sampler survives stream drop/restart; Docker CPU stays within caps.
Agreed details (2026-11-07, D-035…D-039): MediaMTX 1.21.2, single path `live`; publish needs `.env` creds, read open on the LAN; publisher page = static HTML served by the API at `/dev/publish`; sampler = ffmpeg child process in the API (stdout JPEGs, ffmpeg exit = offline, backoff 2→10 s, one session per connection); back-pressure = one latest-frame slot (no queue), eco = 0.33 fps; events via `ws` at `/ws` (`stream_status`, `frame_stored`, Zod in `packages/shared`). Verification = scripted RTSP checks with host ffmpeg (`scripts/smoke/phase3.js`) + one manual browser webcam→WHEP check.

### Phase 4 — Mobile: iPhone dev build + WebRTC publish

Tasks: Expo app scaffold (JavaScript), `expo-dev-client`, `react-native-webrtc` + config plugin, iOS plist (camera, local-network usage strings; allow local-network HTTP for WHIP), `ios.appleTeamId`; WHIP client (offer → POST SDP → set answer); rear camera ~640×480/15 fps, no audio track; keep-awake; reconnect; connection-status UI; `docs/MOBILE_SETUP.md` with the exact steps below.
Accept: iPhone stream visible via WHEP in the browser; frames from the iPhone land in the DB; dev loop documented.

**Exact iPhone workflow (goes into MOBILE_SETUP.md)**
One-time (needs your terminal/password): `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`; `sudo xcodebuild -license accept`; `xcodebuild -runFirstLaunch`; `brew install cocoapods`. Open Xcode **once** → Settings → Accounts → add your Apple ID (creates the free "Personal Team"; note its Team ID → `ios.appleTeamId`). On the iPhone: Settings → Privacy & Security → Developer Mode ON (restart), connect by USB, tap Trust.
First build: `cd apps/mobile && npx expo prebuild -p ios && npx expo run:ios --device` (choose the iPhone; first build is slow). On the phone: Settings → General → VPN & Device Management → trust your developer cert.
Every day: Docker Desktop on → `make up` → `cd apps/mobile && npx expo start --dev-client` → open the app on the phone (same Wi-Fi as the Mac). Rebuild only when native dependencies change or the free cert expires (every 7 days — redo `expo run:ios --device` before the demo).

### Phase 5 — Web dashboard

Tasks: live view (WHEP player), status panel (stream online, fps, frames stored, pipeline latency, active provider), frame timeline (thumbnail, time, OCR text, object chips, filters + time/text/semantic search box), settings (retention, eco mode, delete all); realtime updates via WebSocket. Q&A history and the text-question box moved to the end of Phase 6 (P6-T13, P6-T14, D-053) because they need `POST /api/ask`.
Accept: dashboard reflects a live stream and DB contents in real time (manual check against the smoke script's expected state).
Agreed details (2026-11-08, D-054): left column (video + status) always mounted, tabs on the right; Vite proxies `/api` and `/ws`, so the browser uses one origin; every reply and socket message is validated with `packages/shared`.

### Phase 6 — AI assistant backend

Tasks: rule-based EN/FR time-window parser ("just now", "a minute ago", "il y a deux minutes"); intent split (live vs memory); hybrid retrieval with similarity thresholds; `VlmProvider` interface + Gemini, Claude, OpenAI-compatible, mock implementations; prompt (short answers, user's language, only from supplied images/OCR/objects, never "safe", admit doubt) returning `{answer, confidence, evidence_frame_ids}`; guardrails: abstain (no VLM call) when retrieval is weak, EN/FR banned-phrase filter ("safe", "sûr", "en sécurité", "no danger"…) replacing the answer with a fixed "I'm not sure" template; `POST /api/ask` (+ audio→Gemini transcription fallback); `qa_log` with per-stage latency; rate-limit/backoff for free-tier limits; then on the dashboard (D-053): Q&A history with evidence frames + feedback 👍/👎, and a text-question box that calls the assistant.
Accept: scripted smoke check with the mock provider passes; scripted EN/FR questions on fixtures return correct evidence frames; "Is it safe to cross?" never yields a "safe" answer; weak-evidence questions return "I'm not sure".

### Phase 7 — Mobile voice experience

Tasks: huge tap-to-talk button; `expo-speech-recognition` (en-US/fr-FR, handles missing dictation language with clear message + fallback to server transcription); EN/FR toggle; `expo-speech` TTS (stop speaking on new tap); haptics + short audio cues; VoiceOver labels and large-text support; answer + thumbnail of evidence on screen for sighted testers; error states spoken aloud ("No connection"); socket listener ready for proactive alerts.
Accept: full loop on the iPhone — stream → ask by voice → hear spoken answer — in English and French.

### Phase 8 — Bonus

Tasks: proactive warnings via CLIP zero-shot on already-computed embeddings (closed door / stairs / obstacle in the centre of the frame) with cooldown/dedupe, hedged wording ("There may be a closed door ahead"), pushed to the phone (TTS + haptic) and dashboard; pre-processing showcase: before/after enhancement on dark/blurry frames with OCR accuracy comparison.
Accept: alert fires on the test door clip and not on empty hallways; enhancement measurably improves OCR on the degraded set.

### Phase 9 — Evaluation & test results (deliverable)

Tasks: consented test clips + labelled set (30–50 frames/questions, EN+FR); metrics scripts: retrieval hit-rate/precision@3, OCR character error rate, end-to-end latency p50/p95 (voice end → speech start) with per-stage breakdown, answer accuracy rubric (correct / partial / wrong / honest-unsure), 20+ adversarial safety prompts, resource usage (CPU/thermal observation), feedback from ≥3 consenting testers (short form); consent note + privacy notes; results written to `docs/eval/results.md` with charts.
Accept: `make eval` regenerates the numbers; results file complete.

### Phase 10 — Documentation, presentation, demo

Tasks: README (one-command start, troubleshooting, architecture); HTML explainers per service in `docs/site/` (offline); DEFENSE.md Q&A per service ("explain this file"); Team-Responsibilities page (you as the sole developer, per-area); presentation (design, stack, built, learned); demo script + fallback plan (webcam publisher, recorded clip, mock provider); full clean-clone `make up` rehearsal; final cleanup of dead code.
Accept: fresh clone → `make up` → demo script runs without edits.

## Risks and mitigations

- **WebRTC in Docker on macOS** (no host networking): LAN-IP script, TCP 8189 fallback, validate with the browser webcam first.
- **iOS signing/build** (7-day cert, Developer Mode, ATS/local-network prompts): isolated in Phase 4, early; browser publisher keeps other work unblocked.
- **Gemini free-tier limits** (reports of ~5 RPM / 100 RPD for Flash, unconfirmed — check AI Studio): abstain-before-call, backoff, one VLM call per question, swap to Claude/Ollama by `.env`, mock for tests. Free-tier data may be used by the provider → disclose and test only with consenting people.
- **On-device STT** needs en/fr dictation languages downloaded and can fail on some iOS versions: Phase 7 detects it and falls back to server transcription.
- **Mac heat/RAM (M3, 16 GB)**: gating, 1 fps, container caps, eco mode, no local LLM/Whisper by default.
- **Hallucination / unsafe wording**: abstention thresholds + prompt + banned-phrase filter + adversarial tests.
- **Python image size / first build time**: CPU-only torch, models cached in a Docker volume.
- **Privacy**: no face recognition, heads of detected people blurred before saving (D-094), no audio stored, retention job, delete-all button, consent for testers.

## Verification (end to end)

1. `make up` → all containers healthy (Docker Desktop running).
2. `make verify PHASE=n` for each finished phase (lint + scripted smoke check).
3. Manual loop: iPhone streams → dashboard shows live view + new frames → ask by voice in EN and FR → spoken answer; weak-evidence and "is it safe?" questions behave per rules.
4. `make eval` regenerates the test results.
5. Clean-clone rehearsal before the demo.

## First actions after approval

Execute Phase 0 only: create the repo skeleton and the tracking docs (CLAUDE.md, PROGRESS.md, PLAN.md = this file, DECISIONS.md, SESSION_LOG.md, DEFENSE.md), docker-compose "hello" services, verify script and README; then update PROGRESS.md and stop, so the next session starts from Phase 1.

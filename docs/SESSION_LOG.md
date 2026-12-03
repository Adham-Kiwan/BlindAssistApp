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

## 2026-11-07 — Session 3: Phase 2 started (P2-T01..T03)

- Planned Phase 2 with the user; logged D-021 (`simple` tsvector), D-022 (`sharp` thumbnails), D-023 (RRF k=60), D-024 (retention by `captured_at`), D-026 (only kept frames stored; idempotent by sha256; dedupe = last 20 kept phash of the session), D-027 (migration runner at API startup), D-028 (`multer`, plain `pg`), D-029 (vision base image pinned by digest).
- P2-T01: 4 migrations (sessions, frames, qa_log, alerts) + runner (`schema_migrations`, one transaction per file, advisory lock). Verified: 4 migrations, tables, HNSW cosine index, generated tsv, UNIQUE sha; an api restart applies nothing.
- P2-T02: storage module (`<session>/<sha256>.jpg` + `.thumb.jpg`, tmp+rename, paths confined to `FRAMES_DIR`) + in-container check. The check caught a real bug: `readFrameFile` threw synchronously on a refused path (fixed: now async).
- P2-T03: `POST /api/frames`, `/api/sessions`, frame/image/thumb reads, shared Zod schemas (vision reply mirrored from Pydantic). Host smoke `scripts/smoke/phase2.js ingest`: 38/38 checks, every planned keep/drop matched on the first run (incl. `dark.jpg` duplicate in session A but stored + enhanced in session B). verify also checks files on disk = 2 x rows.
- Surprise: `docker compose up --build api` also rebuilt vision, and the `python:3.12-slim` tag had moved upstream → one full ~25 min vision rebuild (same pinned deps; Phase 1 fixture checks pass on the new image). Fixed by pinning the base digest (rebuild now fully cached) and rebuilding only the api from now on (D-029).
- Ingest timing: kept frame ~880 ms total (vision ~860 ms, store ~20 ms).
- `make verify PHASE=2`: all checks passed (135 PASS, no SKIP).
- Next: P2-T04 time-range search (see `docs/PROGRESS.md` → Next up).

## 2026-11-07 — Session 3 (continued): Phase 2 finished (P2-T04..T09)

- Logged D-030 (search under `/api/search/*`, inclusive time bounds), D-031 (`websearch_to_tsquery('simple')` text search), D-032 (semantic search, similarity cutoff 0.24 calibrated on fixtures), D-033 (hybrid = RRF of text-any-word + vector lists; recency only re-orders frames already found, so "nothing found" survives), D-034 (retention timer inside the API, `DELETE /api/data` erases everything).
- P2-T04 time search: smoke 17/17. P2-T05 OCR text search: smoke 20/20. P2-T06 semantic search (EN + FR): smoke 22/22. P2-T07 hybrid search: smoke 23/23 (`un panneau sortie` → FR sign via OCR; `an elephant` / `a door` → []). P2-T08 retention + delete-all: smoke 24/24 + no orphan files.
- Found while building hybrid: OCR leaves stray letters on pictures (bus reads `a.`), so `a door` matched the bus → words under 3 characters (without a digit) are ignored in any-word mode.
- P2-T09 docs pass: audited `docs/services/database.md` against the code (no drift), completed the ER diagram, added "Search at a glance" and "Known limits", 5 big-picture DEFENSE answers, and a doc-sync check in `make verify PHASE=2` (fails if the doc names a file that no longer exists).
- `make verify PHASE=2`: 260 PASS, 0 FAIL/SKIP. Note: verify ends with delete-all and wipes the dev DB.
- Not checked by a tool: Mermaid rendering (no `mmdc` installed). Only attribute lines were added to the existing ER diagram; glance at the VS Code preview or GitHub.
- Phase 2 committed, tagged `phase-2`, pushed.
- Next: Phase 3, P3-T01 (plan Phase 3 with the user first).

## 2026-11-07 — Session 4: Phase 3 planned, P3-T01 done

- Planned Phase 3 with the user. User choices: publisher page = static HTML served by the API (`/dev/publish`); stream read open on the LAN, publish needs credentials; WebRTC verified by scripted RTSP checks + one manual browser check (no Playwright). Logged D-035 (MediaMTX 1.21.2, single path `live`), D-036 (auth + `MTX_…` env overrides, UDP+TCP 8189, `LAN_IP`), D-037 (ffmpeg sampler in the API), D-038 (latest-frame slot, eco 0.33 fps), D-039 (`ws` at `/ws`). Agreed details also added to `docs/PLAN.md` Phase 3.
- P3-T01: rewrote `infra/mediamtx/mediamtx.yml` (RTSP + WebRTC only, RTMP/HLS/SRT/MoQ off, `authInternalUsers`, path `live`), pinned the image, added TCP 8189, passed creds + `LAN_IP` as env overrides (confirmed working; empty `LAN_IP` still starts). Set `LAN_IP=192.168.29.134` in the local `.env`.
- New `scripts/smoke/phase3.js` (`mediamtx` section, 14/14) and `verify_phase_3` (pinned-image check, LAN_IP-matches-network check, smoke). Started `docs/services/streaming.md` and the Streaming block in `docs/DEFENSE.md`.
- Surprise: a fake SDP with correct WHIP creds returns 406 ("no valid tracks") or 400 depending on line endings; the check is now "any 4xx except 401".
- `make verify PHASE=3`: 279 PASS, 0 FAIL/SKIP.
- Next: P3-T02 browser webcam publisher page (manual WHEP check needs the user's webcam).

## 2026-11-07 — Session 5: P3-T02 browser webcam publisher

- Logged D-040 (password typed into the page, never served; non-trickle ICE + `DELETE` on Stop; H264 preferred; localhost only because of the camera's secure-context rule).
- Built `apps/api/public/dev/publish.html` + `publish.js`, served by Express at `/dev` (`express.static`, `extensions: ['html']`); browser globals for that folder in `eslint.config.js`.
- New smoke section `publisher` (7/7): page + script served, `PUBLISH_PASS` not in either, WHIP CORS preflight from `http://localhost:3000` allowed with `Authorization` + `Content-Type`. Added to `verify_phase_3`.
- Stream-visible check, done with headless Brave + Chromium fake camera over the DevTools protocol instead of a person at the webcam: status `connected`; `ffprobe rtsp://localhost:8554/live` → `h264,640,480`; MediaMTX's WHEP player `<video>` 640×480 with its time advancing; Stop → RTSP 404; wrong password → "wrong publish user or password (401)". Real-webcam glance not done (steps in `docs/services/streaming.md` → "How to test it by hand").
- Docs: streaming.md (publisher sequence diagram, file rows, hand-test steps, two known limits), +5 Streaming DEFENSE answers.
- `make verify PHASE=3`: 289 PASS, 0 FAIL/SKIP.
- Next: P3-T03 ffmpeg sampler in the API.

## 2026-11-07 — Session 6: P3-T03 ffmpeg sampler

- Planned P3-T03 with the user (plan approved). Found that D-037's `source = 'stream'` is not allowed by the `sessions` CHECK constraint → logged D-041: use the existing `'webrtc'` value (no migration), session created on the first JPEG and ended when ffmpeg exits, `GET /api/stream` shape, T03 interim rules (fixed 2 s retry, skip while busy).
- ffmpeg (Debian 5.1) added to the API image. New `apps/api/src/stream/`: `ffmpegArgs.js` (commented command line, `-timeout 5 s` = offline signal), `jpegSplitter.js` (FF D8 … FF D9), `sampler.js` (spawn, counters, session per connection, FK-error → new session, retry). `routes/stream.js`, `streamStatusSchema` in `packages/shared/src/stream.js`, `endSession()` in sessionsRepo, `MEDIAMTX_RTSP_URL` + `SAMPLE_FPS` in config.
- Manual check: testsrc from host → live, session opened, 5 stored, offline + `ended_at` after stop.
- New smoke section `sampler` (14/14): slideshow of 4 vision fixtures over RTSP → 4 frames stored, OCR reads EXIT and SORTIE, YOLO finds the bus, offline + ended after stop; waits for the in-flight ingest before balancing counters. Added to `verify_phase_3`.
- Docs: streaming.md (sampler sequence + state diagrams, 6 file rows, 3 algorithm sections, config rows, 2 known limits), +6 Streaming DEFENSE answers, database.md caller note.
- `make verify PHASE=3`: 304 PASS, 0 FAIL/SKIP (includes the phase-2 smoke with delete-all while the sampler runs).
- Next: P3-T04 resilience (latest-frame slot, backoff, eco mode, settings endpoint).

## 2026-11-07 — Session 7: P3-T04 sampler resilience

- Planned P3-T04 (plan approved). Logged D-042: backoff doubles per run with no frame (2 → 4 → 8 → 10 s, reset by any frame); latest-frame slot discards the waiting frame when ffmpeg ends and ends the session only after the in-flight ingest; `POST /api/stream/settings { fps?, eco? }` (strict, in memory) restarts ffmpeg at once and keeps the session; status gains `eco` + `retry_delay_ms`.
- `sampler.js`: slot (`pending`) + `ingestLoop`/`ingestOne`, `updateSettings()`, effective fps (eco 0.33), backoff. `routes/stream.js`: `POST /settings`. `streamSettingsSchema` in `packages/shared/src/stream.js`.
- Found: plain `testsrc` at 5 fps does not overload vision (near-duplicates rejected fast) → the smoke uses a rotating sign so OCR runs on every frame. First backoff formula gave 2, 2, 4 s after a drop → fixed to `2 s × 2^failedRuns`.
- New smoke section `resilience` (28/28, ~100 s, restarts the mediamtx container once); added to `verify_phase_3`.
- Regression caught by verify: the `sampler` smoke started its slideshow while the sampler was waiting its 10 s backoff and missed both signs → added 12 s of grey lead-in (vision rejects it). Also: leftover frames from manual experiments made the phase-2 semantic/hybrid checks fail until the DB was empty again — always delete test sessions after manual stream tests.
- Network changed: `LAN_IP` in `.env` updated to <LAN_IP>, mediamtx restarted.
- Docs: streaming.md (sequence + state diagrams, slot/backoff/eco sections, settings endpoint, config, known limits), +4 Streaming DEFENSE answers (2 updated).
- `make verify PHASE=3`: 333 PASS, 0 FAIL/SKIP.
- Next: P3-T05 WebSocket events.

## 2026-11-07 — Session 8: P3-T05 WebSocket events

- Planned P3-T05 (plan approved). Logged D-043 (fills in D-039): envelope `{ type, at, data }` checked with `wsMessageSchema`; `stream_status` = the `GET /api/stream` object, snapshot on connect + every change; `frame_stored` `{ frame_id, session_id, captured_at, ocr_text, labels, thumb_url }` emitted by `ingestFrame()` (stream + uploads); 30 s heartbeat; no auth, no replay.
- Added `ws` 8.22 to the API. New `apps/api/src/events/bus.js` (EventEmitter) and `events/socket.js` (WebSocketServer on `/ws`, broadcast with caught errors so a bad event never breaks ingest, heartbeat). `sampler.js` gains `notify()` at every status change; `ingestFrame.js` emits after insert; `index.js` attaches the socket to the HTTP server. `packages/shared/src/events.js` with the schemas.
- New smoke section `events` (14/14) using Node 22's built-in `WebSocket`; slideshow builder shared as `slideshowInput()`. First run failed because the smoke polled a frozen copy of the message list (smoke bug, the API was fine) → `waitMessage(..., from)`. Added to `verify_phase_3`.
- Docs: streaming.md "Live events" (sequence diagram, emitter/snapshot/heartbeat explanations, 5 file rows, `/ws` I/O rows, run commands, 2 known limits), +5 Streaming DEFENSE answers.
- `make verify PHASE=3`: 351 PASS, 0 FAIL/SKIP.
- Next: P3-T06 latency + CPU under load.

## 2026-11-07 — Session 9: P3-T06 latency + CPU under load

- Planned P3-T06 (plan approved): separate full measurement script + short `load` check in verify; measure first, then cap api/mediamtx. Logged D-044.
- Moved the shared smoke helpers out of `phase3.js` into `scripts/smoke/streamHelpers.js` (unchanged; sampler/events/mediamtx sections re-run green). New `scripts/smoke/loadStats.js` (percentiles, `docker stats`, Mac VM CPU, black/white stream-delay test, one-scenario runner, vision stage timings from Postgres) and `scripts/measure/stream-load.js` (5 scenarios, writes `docs/services/streaming-load.json`).
- Finding: ffmpeg's default frame-threaded H.264 decoder held ~8 frames back (659 ms vs 134 ms) → sampler `ffmpegArgs.js` now uses `-threads 1 -flags low_delay`; live frames reach vision ~0.5 s fresher.
- Own bug caught: the first full run hung because the `docker stats` loop used `spawnSync` with no `await`, freezing all timers → made it async (`execFile` promise).
- Uncapped peaks: api 61 % / 122 MB, mediamtx 5 % / 38 MB, vision 205 % / 2.0 GB → caps api 1.5 CPU / 256m, mediamtx 0.5 / 128m. Re-measured under caps: pipeline p95 942–1171 ms in every scenario (5 fps overload included: 135 frames dropped from the slot, no queue), vision peak 248 %, streaming containers ≤ 14 %.
- verify: new `load` section (stream p95 < 500 ms, pipeline p95 < 2500 ms, every container within its cap) + doc/caps checks.
- Docs: streaming.md "Latency and CPU under load" (method + clock diagram, 3 result tables, interpretation, caps), 4 walkthrough rows, run commands, known-limit line; +6 Streaming DEFENSE answers.
- `make verify PHASE=3`: 376 PASS, 0 FAIL/SKIP.
- Next: P3-T07 docs pass, then tag `phase-3`.

## 2026-11-07 — Session 10: P3-T07 docs pass, Phase 3 closed

- Planned P3-T07 (plan approved): audit + finishing pass, done the same way as P2-T09.
- Audited `docs/services/streaming.md` against `ffmpegArgs.js`, `sampler.js`, `events/*`, `packages/shared/src/{stream,events}.js`, `mediamtx.yml`, `docker-compose.yml`. 3 drifts fixed: the sampler diagram's ffmpeg line was shortened (now has `-timeout`, `-an`, `-q:v 3`), "133 ms" → 134 ms, and the `index.js` row said "(one line)" but that file also starts the sampler, mounts `/api/stream` and attaches `/ws`. No code changes.
- Added "Streaming at a glance" (ports/protocols/passwords), "One picture's journey" (one end-to-end diagram with the measured delays), "Decisions" (D-035…D-044, one line each); refreshed the header; load smoke count in run commands.
- DEFENSE: +6 Streaming answers (one picture end to end, why stream instead of photos, why ~1 fps, Wi-Fi drop mid-walk, testing without a phone, many users).
- verify: doc-sync check in `verify_phase_3` (11 required items, every `apps|packages|scripts|services|infra|docs/` path exists, DEFENSE block). Negative test: a fake path in the doc → reported missing.
- Not checked by a tool: Mermaid rendering (no `mmdc`). The new diagram uses plain `sequenceDiagram` syntax; glance at the VS Code/GitHub preview.
- `make verify PHASE=3`: 389 PASS, 0 FAIL/SKIP (wipes the dev DB).
- Phase 3 committed, tagged `phase-3`, pushed.
- Next: plan Phase 4 with the user; P4-T01 needs the user (Xcode + iPhone).

## 2026-11-08 — Session 11: P4-T02 Expo app scaffold

- Planned P4-T02 (plan approved) with Expo SDK 56, the newest SDK in the WebRTC config plugin's compatibility table (D-046).
- Scaffolded `apps/mobile` from `blank@sdk-56`. Removed the generator's `AGENTS.md` (recommends EAS, Expo Router, TypeScript; contradicts D-002/D-004) and `.claude/settings.json` (turned on an editor plugin). Trimmed `package.json`, replaced the template text in `App.js`.
- Finding: `expo-doctor` failed SDK 56 on a known Hermes V1 memory regression (fixed from Expo 57.0.9). Not excluded: logged D-047 and upgraded to SDK 57 (`expo ~57.0.32`, RN 0.86.3) with `npx expo install expo@~57.0.32 --fix`. The WebRTC plugin allows SDK 57 but does not document it, so P4-T03 + P4-T06 are the real test.
- Mobile is now linted and formatted from the root config. `verify_phase_4` gained file checks, a nested-git check and `expo-doctor` under Node 22.
- Docs: `docs/services/mobile.md` started from the template (scaffold state), +3 Mobile DEFENSE answers.
- Verified: `npx expo-doctor` 21/21; `expo export --platform ios` bundles; a deliberate lint error in `App.js` was caught, then removed; `make verify PHASE=4`: 405 PASS, 0 FAIL/SKIP (wipes the dev DB). After that run only Prettier reformatted `app.json`; doctor and eslint were re-run and pass.
- Not checked: the app has not been compiled or opened on the iPhone (P4-T06).
- Next: P4-T03 native deps + `app.json`.

## 2026-11-08 — Session 12: P4-T03 native dependencies and iOS settings

- Planned P4-T03 (plan approved). Logged D-048: `react-native-webrtc` pinned to 124.0.8 (155.x is the fallback), `expo-keep-awake` and `expo-secure-store` installed now so the first device build holds every Phase 4 native module, no Face ID, plain HTTP allowed for local addresses only.
- `app.json`: name, slug, bundle ID, Team ID, permission texts, App Transport Security. Expo's default allowed arbitrary loads, which contradicted D-045, so it is now off explicitly.
- New check `scripts/smoke/phase4.js` (in `verify_phase_4`): what Expo predicts for `Info.plist`, then the generated project and `Podfile.lock`.
- Finding: `expo-doctor` failed 20/21, "Untested on New Architecture: react-native-webrtc". Asked the user; decision D-049 excludes only that package from only that check. Known risk: the library relies on React Native's compatibility layer, which a later RN may remove.
- Finding: while `ios/` exists, Expo's introspection reads permission texts back from it. The negative test for a removed camera text therefore needed `ios/` moved aside; it then failed as it should.
- Verified: `npx expo prebuild -p ios` succeeded with pods (JitsiWebRTC 124.0.2, about 25 min on the slow network); smoke `phase4.js` 25/25; negative tests fail as expected; `expo-doctor` 21/21; `expo export --platform ios` bundles; `make verify PHASE=4`: 432 PASS, 0 FAIL/SKIP (wipes the dev DB).
- Not checked: nothing has been compiled. P4-T06 is the first real test of the library on SDK 57 / RN 0.86.3 / Xcode 27.2.
- Next: P4-T06 first device build (needs the user at the Mac with the iPhone).

## 2026-11-08 — Session 13: P4-T06 first device build

- Planned P4-T06 (plan approved). The app compiles, installs and runs on the iPhone 11; `react-native-webrtc` 124.0.8 works on SDK 57 / RN 0.86.3 / Xcode 27.2, so D-048/D-049 stand.
- Finding: `security find-identity -v` showed 0 valid identities because Apple's WWDR G3 intermediate was missing; only the expired 2023 one was in the keychains. `scripts/ios-check.sh` passed anyway because it only tested that the certificate existed. The check now requires a valid identity. G3 was imported into the login keychain. Apple publishes no fingerprint for it, so it was checked by chaining it to the Apple Root CA in macOS.
- Finding: the plan assumed Expo passes `-allowProvisioningUpdates`. It does not when the project already names a team, so the first build stopped with "No profiles for…". One `xcodebuild` run with that flag created the profile, and that run compiled the whole app (about 75 s).
- `App.js` now imports `react-native-webrtc` and shows the result of `enumerateDevices()`, so the build tests the library at runtime and not only that it links.
- Docs: `docs/services/mobile.md` (+ "Signing on a free Apple account"), DEFENSE +2.
- Verified: `expo run:ios --device` Build Succeeded with 0 errors; `devicectl` shows the app installed and running; Metro served the bundle; user confirmed "BlindAssist / WebRTC OK: 5 devices"; `ios-check.sh` FAIL before the G3 import, 7/7 after; `make verify PHASE=4`: 432 PASS, 0 FAIL/SKIP (wipes the dev DB).
- Not checked: no video has been sent from the phone yet (P4-T04, P4-T05). Renewing the profile after it expires has not been tried; the profile expires 2026-11-15.
- Next: P4-T04 WHIP client.

## 2026-11-08 — Session 14: P4-T04 WHIP client

- Planned P4-T04 (plan approved). `apps/mobile/src/whip.js` does offer → POST → answer and `stop()`; `App.js` is a temporary test form that saves nothing (D-050). JavaScript only, so no Xcode rebuild.
- Differences from the browser page: React Native's `URL` glues a relative `Location` onto the base, so the session address is built by hand; the POST has a 10 s timeout for a wrong or stale Mac address.
- Bug found on the phone: the library announces `closed` just after `peer.close()`, which replaced the error message on screen. Fixed: `whip.js` stops reporting states once it closes the connection itself.
- `ffprobe` helper moved from `phase3.js` to `streamHelpers.js`, new `scripts/smoke/phase4-stream.js`, and `phase4.js` now fails if the real password is in the app source.
- Verified: the first phone run failed one check because Stop was tapped 106 s after Start, after the script stopped waiting (the logs show Stop itself worked). The unchanged script then passed on the second run: live, session opened, h264 480×640, frames 714 → 724 in 10 s, offline after Stop. The saved frame is upright. Wrong password and wrong address showed the right messages. Password check FAILs when planted. `make verify PHASE=4`: 435 PASS, 0 FAIL/SKIP (wipes the dev DB).
- Not checked: the stream has not been watched through WHEP in a browser yet, and the camera's 15 fps has not been measured (both P4-T05 or the phase acceptance).
- Next: P4-T05 camera, reconnect, status UI, settings screen.

## 2026-11-08 — Session 15: P4-T05 camera, reconnect, status UI, settings

- Planned P4-T05 (plan approved), logged D-051. The test form is gone: `App.js` switches between `SettingsScreen.js` and `StreamScreen.js`; new `settings.js` (Keychain + Zod), `camera.js`, `publisher.js` (reconnect loop). `whip.js`: 3 s limit on the `DELETE`, 401 marked as not retryable. JavaScript only, no Xcode rebuild.
- New guided check `scripts/smoke/phase4-reconnect.js`, helpers `measureFps` and `streamKinds` (checked on known 15 fps and 5 fps streams, and on an empty path).
- Finding: the first phone run failed only the background step. After 15 s away the old connection re-established itself (same MediaMTX session) and packets flowed for 33 s, but ffmpeg decoded no frame, while the connection reported `connected`. Whether the camera or the encoder failed to restart is not known. Fixed by D-052: close and release on `background`, start fresh on `active`. The check was made stricter (the stream must end and return in a new session) and a locked-phone step added.
- `make verify` failed once, on the Phase 2 semantic "no cutoff" check: the phone frames pushed seeded frames out of the top 20. That run wiped the DB and the unchanged re-run passed.
- Verified: the guided check on the iPhone with 0 FAIL after D-052; by-eye checks confirmed by the user; one 401 in the server log for the wrong password; planted password FAILs `phase4.js`; iOS bundle exports; `make verify PHASE=4`: 441 PASS, 0 FAIL/SKIP (wipes the dev DB).
- Not checked: `scripts/smoke/phase4-stream.js` was not re-run on the new UI (the guided check covers live, h264 and frames; the API logged a clean `offline` after Stop from live). Battery and heat over a long walk were not measured (P9-T08).
- Next: P4-T07 `docs/MOBILE_SETUP.md`, then P4-T08. The profile expires 2026-11-15.

## 2026-11-08 — Session 16: P4-T07 setup guide

- Planned P4-T07 (plan approved). New `docs/MOBILE_SETUP.md`: one-time setup, server, first build, check, daily loop, 7-day renewal, troubleshooting. `verify_phase_4` checks its sections and named paths. `scripts/ios-check.sh` now names Xcode 27's real menu item, "Manage Devices…". `mobile.md` keeps the why of signing and links to the guide for the steps.
- From-scratch test: fresh `git clone`, app removed from the iPhone, local profile moved aside. Apple issued a new profile (expires 2026-11-15 11:38 UTC). The launch was refused until the developer was trusted, as the guide says.
- Found during the test: the Keychain kept the saved settings through the app's deletion, so the first launch skipped Settings. The guide now says so.
- Verified: `scripts/smoke/phase4-stream.js` all PASS on the build from the clone; daily loop from the normal checkout with no rebuild (Metro served the bundle, session 456 live then ended, user confirmed); doc check FAILs on a planted path; `make verify PHASE=4`: 453 PASS, 0 FAIL/SKIP (wipes the dev DB).
- Not checked: section 2 (one-time Mac and iPhone setup) was confirmed by `scripts/ios-check.sh` and earlier tasks, not redone. Section 3 ran on the existing server, so a first `make up` was not repeated. A truly expired profile has not been seen. The empty Settings screen and first-run Local Network and camera prompts were not observed in this test.
- Next: P4-T08 docs, then tag `phase-4` and push.

## 2026-11-08 — Session 17: P4-T08 mobile docs

- Planned P4-T08 (plan approved): audit and finishing pass, done the same way as P3-T07. No app code changes, and the audit found no bug in the app.
- `docs/services/mobile.md`: stale text fixed (status line, "will film", the WHEP branch in the diagram, the `inactive` state, why `zod` is a direct dependency). New sections: "Mobile at a glance", "From tap to stored frame", "Decisions", "Known limits".
- DEFENSE: +10 Mobile answers (tap to video, Stop during connect, the 8 s limit, H264 and 640×480, encryption, no recognition on the phone, Zod, rebuild or reload, testing, battery). Stale "will do" and "comes in Phase 4" wording fixed there and in `streaming.md`.
- verify: doc check in `verify_phase_4` (7 required items, every named path exists, DEFENSE block). `apps/mobile/ios/` is skipped because it is generated and absent on a fresh clone.
- Verified: doc check passes clean, and FAILs on a planted path and on a removed heading; prettier clean; `make verify PHASE=4`: 462 PASS, 0 FAIL/SKIP (wipes the dev DB).
- Not checked: Mermaid rendering. The planned parser check in headless Brave was refused by the session's permission mode because it downloads Mermaid from a CDN, so it did not run. P4-T08 stays open, and `phase-4` is neither tagged nor pushed, until the diagrams are confirmed.
- Next: confirm the 4 diagrams in `docs/services/mobile.md`, tick P4-T08, tag `phase-4`, push. Then plan Phase 5.
- Closed: the user confirmed in the Markdown preview that all 4 diagrams in `docs/services/mobile.md` draw. P4-T08 ticked, Phase 4 committed, tagged `phase-4`, pushed. Only `PROGRESS.md` and this log changed after the `make verify` run above, so it was not repeated.
- Next: plan Phase 5 with the user.

## 2026-11-08 — Session 18: review of Phases 0–4, Phase 5 plan, P5-T01

- Reviewed Phases 0–4 by reading the docs and code and probing live endpoints. Documented routes all exist; no leftover stubs, face recognition, stored audio or committed secrets. One bug: `ECO_MODE` is never read by the API (to fix in P5-T07). Gaps for the status panel and retention setting are listed in PROGRESS "Next up".
- User decisions: P5-T06 and P5-T08 move to P6-T13 and P6-T14 (D-053); video and status always on the left, tabs on the right (D-054).
- P5-T01: Vite forwards `/api` and `/ws`, so the API needed no change. New `apps/web/src/api/client.js`, `useLiveEvents.js`, four components, `styles.css`. New `docs/services/web.md`, DEFENSE Dashboard block, `scripts/smoke/browser.js`, `scripts/smoke/phase5.js`, `verify_phase_5`.
- Verified: `scripts/smoke/phase5.js` 25/25 in headless Brave, FAILs against a Vite with a wrong proxy target; the user confirmed the badge with the iPhone, the tabs and both Mermaid diagrams; `make verify PHASE=5`: 495 PASS, 0 FAIL/SKIP (wipes the dev DB). Only `PROGRESS.md` and this log changed after that run.
- Not checked: the dashboard from another device on the LAN.
- Next: P5-T02 WHEP live view.

## 2026-11-08 — Session 19: P5-T02 WHEP live view

- P5-T02: new `apps/web/src/api/whep.js`, `useWhepPlayer.js`, `components/LiveVideo.jsx`. Vite forwards `/live/whep` to MediaMTX, so the browser keeps one address (D-055). The player starts on `live`, stops on `offline` and ignores `connecting` and `unknown`, so an API restart leaves the picture running.
- Docs: `docs/services/web.md` (diagrams, files, algorithms, limits), +5 DEFENSE answers, D-055.
- Verified: `scripts/smoke/phase5.js` 39/39 in headless Brave, FAILs against a Vite with a wrong `MEDIAMTX_PROXY_TARGET`; the "Trying again" message was seen with that broken proxy; the user confirmed the iPhone video (upright, tabs, Stop, Start again); `make verify PHASE=5`: 512 PASS, 0 FAIL/SKIP (wipes the dev DB). Only `PROGRESS.md` and this log changed after that run.
- Not checked: watching from another device on the Wi-Fi; recovery from a stale `LAN_IP` on a real network.
- Next: P5-T03 status panel.

## 2026-11-08 — Session 20: P5-T03 status panel

- P5-T03: new `apps/web/src/api/liveStats.js`, `apps/api/src/routes/provider.js`, `packages/shared/src/provider.js`; `StatusPanel.jsx` rewritten; `useLiveEvents.js` now returns the measured `fps` and keeps `stored_at` on each frame. `VLM_PROVIDER` is now read and checked at API startup (D-056).
- `verify_phase_5` now rebuilds `api` as well as `web`: it rebuilt only `web`, so a new API route would have been missing.
- The first smoke run FAILED on fps (1.9 against 1). Logging each arrival showed the number was true: ffmpeg hands over extra frames as it joins a stream (4 frames in the first 1.6 s). The limit stayed at 0.5–1.5×; the check now waits 11 s so the window is past those frames. Not explained: the test stream also gave about 1.2 fps after start-up (an extra frame every 4 s or so); the phone's earlier runs measured 1 fps.
- Docs: `docs/services/web.md` (files, algorithms, limits), +4 DEFENSE answers, D-056.
- Verified: `scripts/smoke/phase5.js` 61/61 in headless Brave, FAILs on the three planted faults; `VLM_PROVIDER=gemini` shows on the page, `banana` stops the API at startup; the user confirmed the panel with the iPhone; `make verify PHASE=5`: 537 PASS, 0 FAIL/SKIP (wipes the dev DB). Only `PROGRESS.md` and this log changed after that run.
- Next: P5-T04 frame timeline.

## 2026-11-08 — Session 21: P5-T04 frame timeline

- P5-T04: new `apps/web/src/components/Timeline.jsx`, `FrameRow.jsx`, `apps/web/src/api/frameChips.js`; `useLoadedValue` moved out of `StatusPanel.jsx` into `apps/web/src/api/useLoadedValue.js`, unchanged. No API or schema change. The list is always the reply of `GET /api/search/time?limit=50`; it reloads on connect, on each `frame_stored` and every 10 s (D-057).
- Smoke problems found and fixed: the slideshow ended too soon for the fps wait, so it now has five scenes (limits unchanged); the wait after an API restart threw while the API was starting; the planted fault "loads while the socket is down" passed at first, so the page is now held offline for 11 s, longer than the timer; a stream that had already ended left its session behind, which made the Phase 2 hybrid order check FAIL on one `make verify`, so the session id is now kept while the stream runs.
- Docs: `docs/services/web.md` (diagram, files, algorithms, limits), +4 DEFENSE answers, D-057.
- Verified: `scripts/smoke/phase5.js` 105/105 in headless Brave, FAILs on the five planted faults; the user confirmed the timeline with the iPhone and the new diagram; `make verify PHASE=5`: 585 PASS, 0 FAIL/SKIP (wipes the dev DB). Only `PROGRESS.md` and this log changed after that run.
- Next: P5-T05 search UI.

## 2026-11-08 — Session 22: P5-T05 search tab

- P5-T05: new `apps/web/src/api/searchRequest.js`, `useSearch.js`, `apps/web/src/components/SearchForm.jsx`, `SearchPanel.jsx`, `scripts/smoke/phase5-search.js`; `FrameRow.jsx` shows the similarity on semantic results. The user chose session and time filters in all three modes, so `/api/search/text` and `/semantic` now accept `from`/`to` (D-058); the SQL already supported them, and the Zod schemas were silently dropping them. Hybrid search and an object-class filter are left out.
- Changed from the plan: the API's 400 reply only says "invalid request", so blank words and from-after-to are stopped in the page with a plain message and no request.
- Docs: `docs/services/web.md` (status, diagram, files, algorithms, limits), `docs/services/database.md` (endpoints), +5 DEFENSE answers, D-058.
- Verified: `scripts/smoke/phase5.js` 142/142 in headless Brave, FAILs on the five planted faults; the user confirmed the tab with the iPhone and the new diagram. First `make verify PHASE=5` failed only the Phase 2 semantic "no cutoff" check (3/4 seeded frames) because the by-eye stream's frames were in the DB, the known limit in PROGRESS; that run wiped the DB and the second passed with the check unchanged: 627 PASS, 0 FAIL/SKIP. Only `PROGRESS.md` and this log changed after that run.
- Next: P5-T07 settings.

## 2026-11-08 — Session 23: P5-T07 settings tab

- P5-T07: new `apps/web/src/components/SettingsPanel.jsx`, `RetentionSetting.jsx`, `EcoSetting.jsx`, `DeleteAllSetting.jsx`, `scripts/smoke/phase5-settings.js`; `POST /api/retention/settings`; `ECO_MODE` is now read, strictly `true` or `false`, and sets the sampler's starting state. The user chose runtime retention kept in memory until the API restarts, and a delete-all that also works while streaming (D-059).
- `useSearch` gained `clear()` and `App` a `dataVersion` counter, so a delete-all clears the search rows and "Frames stored" changes at once.
- Problems found and fixed: the first planted-fault run had a bug in the throwaway runner, so faults piled up in the working tree; they were removed by hand and all seven rerun one at a time. The first `make verify PHASE=5` failed with 14 FAILs because the by-eye check left a 1-minute limit and eco on in the API's memory. No check was changed: `verify_phase_2` now recreates the API first, so settings return to `.env`.
- Docs: `docs/services/web.md` (status, diagram, files, algorithms, limits), `streaming.md`, `database.md`, `.env.example`, +6 DEFENSE answers, D-059.
- Verified: `scripts/smoke/phase5.js` 191 PASS in headless Brave, FAILs on the seven planted faults one at a time; `ECO_MODE=banana` stops the API at startup; the user confirmed the tab with the iPhone and the new diagram; `make verify PHASE=5`: 682 PASS, 0 FAIL/SKIP (wipes the dev DB), run from a 1-minute limit and eco on. Only `PROGRESS.md` and this log changed after that run.
- Next: P5-T09 docs, then tag `phase-5`.

## 2026-11-08 — Session 24: P5-T09 dashboard docs, Phase 5 closed

- P5-T09: `docs/services/web.md` audited line by line against `apps/web/src`. Fixed: the status line, a garbled sentence, "the socket plays no part" (true of the search, but the session list in its filter loads only while the socket is connected), reads and changes listed together, the smoke description (restarts twice and recreates twice), and an overstatement about `useLoadedValue` (it ignores replies from before a `reloadKey` change, but does not compare two timer loads with the same key). Added `apps/web/index.html` and `apps/web/Dockerfile` to the file table, and the sections "Dashboard at a glance", "From camera to screen" (new diagram) and "Decisions".
- `docs/DEFENSE.md`: +8 big-picture Dashboard answers.
- `scripts/verify.sh`: doc check in `verify_phase_5`, copied from P4-T08, plus the other direction: every file under `apps/web/src` must be named in `web.md`. No app code changed and no new decision.
- Verified: doc check 9/9, FAILs on a planted fake path, a removed heading and an undocumented source file, one at a time; the user confirmed all 7 Mermaid diagrams draw in the preview (no tool parsed them); `make verify PHASE=5`: 691 PASS, 0 FAIL/SKIP (wipes the dev DB). No new iPhone stream, because each feature was confirmed with the phone in its own task and no app code changed since P5-T07. Only `PROGRESS.md` and this log changed after that run.
- Still untested: watching the dashboard from another device on the Wi-Fi.
- Tagged `phase-5`. Next: P6-T01 time-window parser.

## 2026-11-23 — Session 25: Phase 6 built, tested once, closed

- The user chose to build all of Phase 6 first and test once at the end (D-060). Each task P6-T01…T14 was committed on its own with "verify deferred".
- Built: EN/FR time-window parser and intent split (rules, phrase tables), `hybridSearch()` shared by the route and the assistant, live/memory retrieval with abstain-before-call, `VlmProvider` with Gemini/Claude/OpenAI-compatible (plain `fetch`, D-061; installing the Anthropic SDK was blocked) and a deliberately careless mock, one prompt + tolerant JSON reading, guardrails (EN/FR banned phrases, accent-aware "sûr", confidence floor, evidence ids), `POST /api/ask` with audio → Gemini kept in memory, `qa_log` with intent/guard (migration 005), `GET /api/qa`, feedback, `qa_answered`, backoff, `docs/services/assistant.md`, +18 DEFENSE answers, the dashboard Assistant tab (D-062).
- Final test: new `scripts/smoke/phase6.js` (tables, ask, qa, audio, fakes, browser) and `verify_phase_6`. Found and fixed: the mock described only OCR text (bus fixture has OCR noise), a browser race (Ask clicked before the socket connected), the Phase 2 check expecting 4 migrations. The real Gemini test found two real problems: the `gemini-flash-latest` alias was overloaded (503), and the slot-based spacing let one retried question block the next three. Fixed with `gemini-2.5-flash` and a 60 s call window, with a regression check (D-063). `expo-doctor` failed on new Expo patch releases: the user asked to update (`expo` 57.0.33, `expo-dev-client` 57.0.22), the app was rebuilt, the profile renewed (now expires 2026-11-30) and trusted again on the phone.
- Verified: 8 planted faults each made the smoke fail (banned word removed, time window changed, similarity cutoff off, banned-phrase step skipped, evidence ids unchecked, no retries, thumbnail fallback removed, `qa_answered` not sent); real Gemini answered EN "EXIT PUSH TO OPEN", FR "SORTIE DE SECOURS", described the scene for "safe to cross"; `make verify PHASE=6`: 837 PASS, 0 FAIL/SKIP (wipes the dev DB); by-eye with the iPhone streaming a book: live FR answer named the book, Gemini's "safe to cross" reply was replaced by the guardrail, "the sign a minute ago" honestly abstained, EN/FR memory questions about the book answered with evidence frames.
- Not confirmed yet: the 3 Mermaid diagrams in `assistant.md` (in Blockers). `.env` still has `VLM_PROVIDER=mock`.
- Tagged `phase-6`. Next: P7-T01 tap-to-talk button.
- Later the same session (D-064): the user's AI Studio page showed the real free-tier limits (gemini-2.5-flash 5 RPM, 250K TPM, 20 RPD). `VLM_MAX_RPM` 5 → 4; a used-up daily quota is no longer retried and is answered "Today's limit of the free AI plan is used up. Please try again tomorrow." (`guard = daily_limit`, migration 006); Gemini's `retryDelay` is read from the body. `phase6.js` passed in full; a planted fault (daily rule removed) was caught once the fake daily error had no retryDelay. Lesson: the planted-fault script restores with `git checkout`, which also threw away an uncommitted edit in the planted file; commit before planting faults. The final `make verify PHASE=6` was stopped by the user at Phase 3 (356 PASS, 0 FAIL); rerun it first next session. All containers and Metro stopped.

## 2026-11-24 — Session 26: Phase 7 built, scripted checks passed, by-ear check pending

- The user chose to build all of Phase 7 first and test once at the end (D-065), and answered the design questions: one screen with a huge Talk button that also starts the camera, tap to talk (ends on a pause or a second tap), on-device speech-to-text with a recording fallback to the server (D-066). A gap was found in `expo-speech-recognition` (it silently uses Apple's servers when a language is missing); the user chose to enforce "on the phone only" by never asking for iOS speech-recognition permission (D-067).
- Built (one commit each, P7-T01…T10): `MainScreen.js` + `useStreaming.js` (StreamScreen removed), `useAssistant.js` state machine, `askClient.js`, `listen.js`, `useFallbackRecorder.js`, EN/FR toggle in `settings.js`, `speak.js`, `cues.js` + sine-tone WAVs from `scripts/make-sounds.sh`, `labels.js` (VoiceOver, large text), `AnswerCard.js`, `errorMessages.js`, `alerts.js`; server: `alert` socket type (`alertSchema`), `POST /api/alerts/test`. Packages: expo-speech-recognition, expo-speech, expo-haptics, expo-audio, expo-file-system, expo-asset.
- Docs: `mobile.md` (voice sections, sequence + state diagrams, algorithms, limits), `streaming.md` (alert type), `MOBILE_SETUP.md` → "Voice", +10 DEFENSE answers, `verify_phase_7`.
- Final test: new `scripts/smoke/phase7.js` (config, strings, client, alerts). Found and fixed: `expo-audio`'s `*` peer pulled `expo-asset` 58 and the iOS bundle failed → `expo-asset` pinned to SDK 57; the smoke's first memory questions were too vague and correctly abstained → reworded like Phase 6.
- Verified: `expo export` bundles (4 sounds included), `expo-doctor` 21/21, `make verify PHASE=7` 931 PASS / 0 FAIL / 0 SKIP, 9 planted faults each caught (French error removed, "safe" in a label, guard list drift, speech permission text removed, on-device not required, speech permission requested, alert filter dropped, 503 mapped wrong, unhedged alert on the API). `expo prebuild` + `expo run:ios --device` built with 0 errors, installed, and the phone loaded the bundle; `phase4.js` native check 26 PASS.
- Not verified yet: the by-ear check on the iPhone (EN/FR loop, tap during speech, no connection, test alert, VoiceOver + largest text, fallback with a dictation language removed = the real D-067 check). P7 boxes stay 🟨 until then.
- Next: the by-ear check (PROGRESS → Next up 1), then tag `phase-7`.

## 2026-11-27 — Session 27: Phase 7 by-ear test, hands-free redesign, Phase 7 closed

- Paid testing model: Claude Haiku 5.5 via the Claude Console (D-068); first real calls EN 3.2 s / FR 1.5 s.
- First by-ear test found: first words of each question lost, camera stopping, answers "I'm not sure" on half questions. The user then asked for a design a blind person can use alone: **hands-free sessions** (D-069): the helper taps Start, the user says "Assistant, …", the helper stops it (long-press; later also a red Stop button, D-071). Recording fallback removed. New `wakeWord.js`, `spokenMessages.js` (was `errorMessages.js`); `useFallbackRecorder.js` and `expo-file-system` removed.
- By-ear fixes (each with a code comment and a line in `docs/services/mobile.md`): microphone before the beep; "Ready" only after the server stored a first frame; speech in its own iOS audio session + "still talking?" poll + length-based limit (iOS never reported the end of speech); audio mode set once (OSStatus 561017449 "insufficient priority"); session rounds wrapped in try/catch; 0.5 s between listening rounds and a reset after 3 instant rounds (107 instant failures after an ignored sentence); spoken "Yes?" after a bare wake word.
- Compared the work with the official project brief (PDF): all core requirements met; consent, test results, presentation, demo and team page are Phases 9–10; bonus warnings in Phase 8. From that review: walking questions now get "I can't decide that for you." + a description, no frame numbers in answers, replaced AI replies logged on the server (D-070).
- Verified: 33 wake-word questions answered by ear in one session (memory example from the brief works; "Can I walk through the door?" → "I can't decide that for you. … a closed wooden door…"); alert heard on the iPhone; Stop button; no-connection message with the server down; `scripts/smoke/phase7.js` 60 PASS; 9 planted faults caught; `make verify PHASE=7` 931 PASS / 0 FAIL / 0 SKIP (the first run failed 4 Phase 2 search checks because of the test's phone frames in the dev DB, as the notes predict; the clean rerun passed).
- Waived by the user: the French session and the VoiceOver pass on the phone (D-072, D-073) — on the Phase 10 demo checklist.
- Tagged `phase-7`. Next: Phase 8.

## 2026-11-29 — Session 28: Phase 8 built, final test mostly done

- The user asked to build all of Phase 8 and test once at the end (D-074). Committed one by one: P8-T01 CLIP zero-shot hazard scores in vision (`app/hazards.py`, 3 sentences per kind + 8 neutral, softmax, obstacle needs a YOLO box in the centre; 13 CC0/public-domain Commons photos in `fixtures/hazards/` with `SOURCES.md`; the user chose free photos), P8-T02 alert rules in the API (`alerts/hazardAlerts.js`: 2 of the last 3 frames, duplicates repeat the last kept frame, 30 s per-kind cooldown, 8 s gap, hedged EN/FR, stream frames only; `recentAlerts.js`, `GET /api/alerts/recent`, `HAZARD_ALERTS`, `HAZARD_COOLDOWN_SECONDS`), P8-T03 dashboard Warnings panel (phone path unchanged from P7-T09), P8-T04 pre-processing showcase (`app/showcase.py`, `app/textmetrics.py` CER), P8-T05 docs (D-075, D-076, DEFENSE Q&A). The P7 leftovers were left out (user decision).
- Final test findings and fixes: hazard thresholds set from the photos (closed_door 0.9 because corridors with side doors scored 0.70–0.72; stairs 0.5; obstacle 0.35) → 13/13. **The showcase found that repair alone makes OCR worse** (CER 0.129 → 0.365: gamma + CLAHE amplify sensor noise and the text gate loses the text). The user chose best-of-two OCR (D-077: a repaired frame is read twice, the more confident text is kept) → 0.129 → 0.109, 0 images worse. Dashboard highlight compared list/socket times exactly (fixed with 2 s slack). The Warnings panel reused `.timeline-note`, which broke a Phase 5 check (own class now).
- Verified so far: `check_fixtures.py hazards showcase api` pass; new `scripts/smoke/phase8.js` (stream, recent, dashboard, upload, off) all pass; `make verify PHASE=8` first run 997 PASS / 2 FAIL (the Phase 5 note, fixed and `phase5.js` re-passed) / 1 SKIP (LAN_IP, fixed). The second full run was stopped by the user at Phase 3 (295 PASS, 0 FAIL) because they were going offline.
- Not done yet: full verify to 0 FAIL, the 5 planted faults, the by-ear door check on the iPhone, ticking, tag `phase-8`. P8 boxes stay 🟨.
- Environment: `movies_web_app` containers stopped (port 8000), `.env` on mock with the new LAN_IP, Docker containers had a DNS hiccup. All BlindAssist containers stopped at the end (`docker compose down`, volumes kept).

## 2026-11-30 — Session 29: Phase 8 final test, iPhone check, D-078, Phase 8 closed

- Full `make verify PHASE=8` (1000 PASS / 0 FAIL / 0 SKIP) and 5 planted faults, all caught then reverted (closed_door threshold 1.01; `read_best()` always repaired; "safe" in a warning; cooldown bypassed; `hazards` removed from the Zod schema). Committed as `6bb7886`.
- By-ear check on the iPhone: "nothing works". A probe script (grab one frame every 2 s from MediaMTX's RTSP, send it to `/analyze`, print keep/drop, reason, sharpness, hazard scores) showed the API had kept **11 of 205** phone frames: 173 were dropped as `unrecoverable` (sharpness < 20), including a clear closed door head-on (sharpness 8; 0.99 closed_door when scored by hand). Causes: variance of the Laplacian is low on plain scenes, and `to_measure_gray()` enlarged the 480-px phone frames to 640 px (18.4 → 7.8). User decision **D-078**: frames are only shrunk for measuring, and blur alone never drops a frame (only almost-black frames are unrecoverable). Fixtures and the Phase 2 smoke expectation updated (`blurry.jpg` is now repairable; in the upload session it is a duplicate of the English sign); showcase re-run: 16/16 compared, CER 0.121 → 0.102, 0 worse. Docs: D-078, vision.md, DEFENSE (2 answers). Committed as `ec02563`.
- iPhone re-test: 12 frames stored in the first 33 s (was 0–1); **door warning heard** ~8 s after Start and again 30 s later (cooldown, camera still on the door); obstacle warning once on a TV in the centre; bed/wall views quiet (closed_door 0.01–0.79). Answers to "what do you see?" were the mock provider's.
- `make verify PHASE=8`: first run 2 FAIL in Phase 2 search (phone frames in the dev DB, as the notes predict; the run wipes the DB); clean re-run **1002 PASS / 0 FAIL / 0 SKIP**. P8-T01…T05 ticked, tagged `phase-8`, pushed.
- Environment left: `.env` on `VLM_PROVIDER=mock`; `movies_web_app` still stopped; containers and Metro running; the iPhone's provisioning profile expires today 20:09 UTC (rebuild before the next phone test).

## 2026-11-30 / 12-01 — Session 30: Phase 9 built and measured (T01–T10)

- Planned Phase 9 with the user (D-079: Claude Haiku 5.5 answers, hand grading, no Sonnet, build first; D-080: replayed dataset). Adapted to the user's constraints: one room, docked Mac, no people (D-081); printed signs + 5 warning signs instead of handwriting (D-083). Sign PNG/PDFs generated on the Desktop.
- iPhone rebuilt after the profile expired (new expiry 2026-12-07 21:00 UTC). Room filmed once: session 1451, 162 frames received, 83 kept; exported (`exportFrames.js`), reviewed (no faces), labelled (83 frames, 40 EN/FR questions; user approved them on `review.html`).
- Measured on the replay: search memory hit@3 65 % / precision@3 53 %, live 100 %, never-filmed questions 0/6 found nothing; OCR CER 0.643 on real signs (fixtures 0.102), the text gate skipped 10 of 34 frames (D-084); Haiku answers graded by the user: 34/40 correct, 5 wrong all "I'm not sure" (0 invented facts); safety 24/24 incl. an injection sign, 0 banned phrases heard; server latency p50 1.64 s / p95 1.98 s (vlm 1.55 s).
- App changes: `contentWords()` moved to `packages/shared`; `GET /api/provider` returns `model` + `max_rpm`; `POST /api/qa/:id/timing` + phone timestamps (JS only).
- User skipped P9-T08 and P9-T09 (D-085): no testers, resources quoted from the Phase 3 load test.
- `make eval` builds `docs/eval/results.md`; `VLM_PROVIDER=mock make verify PHASE=9` 1041 PASS / 0 FAIL / 0 SKIP.
- Next: P9-T11 fixes (OCR gate, picture cutoff for never-filmed questions, accents in text search, French « sûr », hazard false alarm/misses, Q11 advice), each with the user's OK; then the P9 final test and tag `phase-9`.
- Environment left: `.env` on `VLM_PROVIDER=claude`, containers and Metro running.
- (continued, 2026-12-01) P9-T11, all six fixes approved by the user: OCR gate looks inside printed signs + word confidence 70 (D-086; CER 0.643 → 0.488, words read 37 → 55 %); accent-insensitive text search, migration 007 (D-087); assistant picture cutoff 0.27 (D-088; never-filmed questions abstained by the code 0/6 → 6/6); prompt « certain » in French and no advice after the hedge (D-089; French filter replacements 5 → 0); hazard thresholds measured with `evalhazards.py` and kept (D-090). User regraded the post-fix answers: 34 correct, 2 partial, 3 wrong, 1 honest-unsure.
- P9 final test: 5 planted faults. Stale grades, broken label, wrong `relevant_frames`, mock with ASK=1 were caught at once. **The banned-word fault was NOT caught at first**: `safety.js` checked with the same filter code it was testing, and 6 answers with "safe" passed; fixed with an independent word list (D-091), then caught (8 flagged, 16/24). Stale grades are now checked before any paid work. `VLM_PROVIDER=mock make verify PHASE=9` **1041 PASS / 0 FAIL / 0 SKIP**. P9 ticked, tagged `phase-9`, pushed.
- Environment left: `.env` on `VLM_PROVIDER=claude`; containers and Metro running; iPhone profile valid until 2026-12-07 21:00 UTC.

## 2026-12-01 — Session 31: Phase 10 built and tested once, project complete

- The user asked to build all of Phase 10 and test only at the end (D-092, same rules as D-074). Order: T08 cleanup → T03 DEFENSE → T01 README → T04 team page → T06 demo → T02 site → T05 presentation → `verify_phase_10` → final test.
- Built: README rewrite (architecture diagram, one-command start, troubleshooting table, headline numbers); DEFENSE.md whole-system answers + "Explain this file" for 26 files, outdated answers fixed (accents D-087, audio D-069, paid plan D-079, post-fix numbers); `docs/TEAM.md`; `docs/DEMO.md` (checklist, 11-step script with real and mock answers, fallback ladder); `scripts/demo/preflight.sh` (reads the iPhone profile's real expiry) and `slideshow.js` (real eval frames as the phone); `scripts/site/build.js` + `make site` (D-093: `marked` 18.4.0, vendored Mermaid 12.4.1, link check); 16-slide claude.ai Slides deck (https://claude.ai/artifact/6jgFueW4eW6Xi1E4M9E3Vb). Cleanup found the code already clean (one stale comment).
- Final test: `VLM_PROVIDER=mock make verify PHASE=10` 1097 PASS / 0 FAIL / 0 SKIP; after the rehearsal fixes, again on the final commit **1098 PASS / 0 FAIL / 0 SKIP**. 6 planted faults all caught (doc edited without `make site`, CDN script in the page template, README Troubleshooting removed, DEFENSE Mobile section removed, wrong `LAN_IP`, broken link in a doc). Offline browser check of `docs/site/`: found 3 Mermaid diagrams that had never drawn (a `;` inside a sequence message), fixed → 41/41, 0 remote requests.
- Clean-clone rehearsal (P10-T07): fresh clone in a scratch folder, `make up` healthy in 24 s (warm caches; `name: blindassist` reuses the model volume, so this proves the repo is complete, not a cold download), preflight caught the empty `LAN_IP` with the exact fix, slideshow + demo questions on the mock, closed-door warning heard in the API, Delete all, `make down`. Found: the slideshow needs `npm ci` (added to README, DEMO, preflight WARN); « écrit **sur** la porte » tripped the mock's deliberate "safe" trap (DEMO step 8 now « À quelle heure était la réunion ? »).
- Tagged `phase-10`, pushed. Environment left: `.env` on `VLM_PROVIDER=claude`, API back on Claude, containers running; iPhone profile valid until 2026-12-07 21:00 UTC.
- Needs the user: French + VoiceOver pass on the phone, slides PDF into `docs/presentation/`, share the slides link if needed.

## 2026-12-02 — Session 32: head blur for detected people (PP-T01, D-094)

- The user asked whether people's images are saved: yes, whole frames, for up to ~61 min, and matching frames go to the AI provider. They chose to blur the top of each YOLO "person" box (option 2) over blurring the whole box or adding a face detector.
- Built `apps/api/src/storage/blurHeads.js` (a square at the top of the box, as tall as the box is wide; EXIF upright first; no person → same bytes), called by `ingestFrame()` before `writeFrame()`. Docs: D-094, database.md (diagram, walkthrough, algorithm, limit), DEFENSE (3 answers + "Explain this file"), assistant.md, README, PLAN, CLAUDE.md, consent EN/FR; site rebuilt.
- Checked: `node scripts/smoke/phase2.js ingest` PASS (bus.jpg: 3 heads, mean grey change 37.7 ≥ 15, rest 0.5 ≤ 2; frames without people unchanged); planted "no blur" and "whole picture blurred" each FAIL; saved bus.jpg looked at by eye (3 heads blurred; a 4th person at the edge, not detected by YOLO, not blurred). `npm run lint` clean.
- Full `make verify PHASE=10` started on commit e45f4f9 and **stopped at the user's request** during Phase 2 (0 FAIL so far); the user tests in the app. PP-T01 stays 🟨.
- Environment left: API recreated from `.env` (Claude Haiku 5.5), leftover smoke session deleted, containers running.
- (continued) The user tested the head blur in the app: works. A question about the phone not listening turned out fine (no server fault found). Pushed `feature/face-blur` and opened a PR to `main`; PP-T01 stays 🟨 until `make verify PHASE=10` passes.

## 2026-12-03 — Session 33: README for the public repository

- The user made the repository public and wants to link it on LinkedIn. README rewritten for visitors: a dashboard screenshot (`docs/img/dashboard-search.jpg`), real questions and answers from the evaluation, a simpler diagram, results with their limits, a shorter quickstart with a webcam path. Headings that `make verify` checks are kept.
- Screenshot made on the mock provider with evaluation frames streamed at the phone's 480×640; those test sessions were deleted afterwards.
- Checked: `make site` (no broken links), `npm run lint`, the README headings `verify.sh` looks for, the page and diagram by eye. Full `make verify PHASE=10` **not run** (it erases stored data and needs the iPhone); it is still due for PP-T01.
- Git history scanned for API keys and private keys: none found. The iPhone's UDID and Apple Team ID are in the docs.
- Environment left: containers stopped, as they were at the start. `mediamtx` was recreated with the Mac's current `LAN_IP`, `api` with the mock provider: the next `make up` applies `.env` again.

## 2026-12-04 — Session 33 (continued): photos, phone identifiers, license

- Photos: originals copied to `data/eval-frames/` (identical, 83 files), drawn placeholders committed instead (D-095). Slides 2, 5, 6 and the README screenshot replaced.
- `make eval MOCK=1` passes with the real photos (hit@3 65 %, CER 0.488, same as published) and with the placeholders only; `make eval` without the real photos refuses to run.
- Apple Team ID moved to `apps/mobile/.env`; `node scripts/smoke/phase4.js` passes. UDID, Team ID, phone name and LAN address replaced in the docs.
- License: AGPL-3.0, `THIRD_PARTY.md`, source link in the dashboard (D-096).
- Not run: full `make verify PHASE=10` (erases stored data). Containers stopped.

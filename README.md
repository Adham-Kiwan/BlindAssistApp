# BlindAssist

An AI voice assistant "with eyes" for blind and visually impaired people. The phone camera streams live video over WebRTC. The user says "Assistant, what is in front of me?" or "Assistant, what did the sign on the door say?". The server finds the right frames in a multimedia database, a vision-language model writes a short honest answer, and the phone speaks it in English or French. Warnings such as "There may be a closed door ahead" are spoken without being asked.

University project, _Multimedia Database and Image Processing_, Fall 2026/27. Solo developer: see [`docs/TEAM.md`](docs/TEAM.md).

> **The assistant is a helper, not a replacement for a white cane or guide dog.** It never says something is "safe" (enforced in code, in English and French), says "I'm not sure" when the evidence is weak, has no face recognition, blurs the heads of detected people before saving a frame, stores no audio and deletes old frames.

## What is in the box

| Part             | What it does                                                                                                          | Docs                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| iPhone app       | Hands-free: streams the camera (WHIP), listens for "Assistant…", speaks answers and warnings                          | [`docs/services/mobile.md`](docs/services/mobile.md)         |
| MediaMTX         | WebRTC media server: receives the phone's video, re-serves it as WHEP (dashboard) and RTSP (sampler)                  | [`docs/services/streaming.md`](docs/services/streaming.md)   |
| API (Express)    | Samples ~1 frame/s with ffmpeg, stores frames, search, the assistant, warnings, retention, WebSocket events           | [`docs/services/assistant.md`](docs/services/assistant.md)   |
| Vision (FastAPI) | Quality checks, repair of dark/blurry frames, duplicate check, OCR (EN+FR), YOLO objects, CLIP vectors, hazard scores | [`docs/services/vision.md`](docs/services/vision.md)         |
| PostgreSQL       | The multimedia database: image + OCR text + objects + CLIP vector + time per frame, pgvector and full-text indexes    | [`docs/services/database.md`](docs/services/database.md)     |
| Dashboard        | Live video, timeline, search (time / text / meaning / hybrid), ask a question, warnings, settings                     | [`docs/services/web.md`](docs/services/web.md)               |
| Evaluation       | Replays a labelled recording and measures search, OCR, answers, safety and speed                                      | [`docs/services/evaluation.md`](docs/services/evaluation.md) |

## Architecture

```mermaid
flowchart LR
  subgraph Phone["iPhone (Expo dev build)"]
    CAM[Camera] --> WHIP[WHIP publisher]
    MIC[Mic] --> STT[On-device speech-to-text]
    TTS[Speech + cues]
  end
  subgraph Mac["Laptop: Docker Compose"]
    MTX[MediaMTX]
    API[Express API]
    VIS[Vision service<br/>OpenCV · Tesseract · YOLO · CLIP]
    DB[(PostgreSQL + pgvector<br/>+ frame files)]
    WEB[React dashboard]
  end
  VLM[[AI provider<br/>Gemini / Claude / OpenAI-compatible / mock]]

  WHIP -- WebRTC --> MTX
  MTX -- RTSP, ffmpeg ~1 fps --> API
  API -- frame --> VIS
  VIS -- quality, text, objects, vector --> API
  API --> DB
  STT -- question text --> API
  API -- 2-3 evidence frames --> VLM
  VLM -- answer --> API
  API -- answer after guardrails, warnings --> TTS
  MTX -- WHEP --> WEB
  API -- WebSocket events --> WEB
```

How a question is answered: **parse** (time phrase such as "a minute ago", live or memory question) → **retrieve** (newest frames, or hybrid search: OCR text + CLIP picture + recency fused by rank; nothing good enough → "I'm not sure" without calling the AI) → **one AI call** → **guardrails** (banned phrases, low confidence, no cited frame → fixed "I'm not sure" sentence) → spoken on the phone.

## Quickstart (one command)

Requirements: **Docker Desktop running** and `make`. For the checks and the demo scripts also Node 22 (`nvm use`), ffmpeg (`brew install ffmpeg`) and, once after cloning, `npm ci` (the scripts import the shared schemas).

```bash
git clone https://github.com/Adham-Kiwan/BlindAssistApp.git && cd BlindAssistApp
make up        # creates .env from .env.example, builds and starts postgres, mediamtx, vision, api, web
```

The first `make up` downloads the AI models (~0.9 GB CLIP, kept in the `models` Docker volume) and builds the vision image, so it takes a while; later starts take seconds. It starts on the **mock** AI provider, which needs no key or internet.

| Service       | URL                                                                   |
| ------------- | --------------------------------------------------------------------- |
| Dashboard     | http://localhost:5190                                                 |
| API health    | http://localhost:3000/health                                          |
| Vision health | http://localhost:8100/health                                          |
| Webcam test   | http://localhost:3000/dev/publish (the laptop camera plays the phone) |
| MediaMTX      | http://localhost:8889/live/ (built-in player for the `live` stream)   |

Then edit `.env`:

- **Phone streaming:** `LAN_IP=` the Mac's Wi-Fi address (`scripts/lan-ip.sh`) and a real `PUBLISH_PASS`, then `docker compose up -d mediamtx api`.
- **Real AI answers:** `VLM_PROVIDER=gemini` + `GEMINI_API_KEY` (free tier), or `claude` + `ANTHROPIC_API_KEY`, or `openai` + `OPENAI_COMPAT_URL` (e.g. a local Ollama), then `docker compose up -d --no-deps --wait api`.

Other commands:

```bash
make ps                      # container status
make logs                    # follow all logs
make down                    # stop everything (volumes kept)
make verify PHASE=10         # lint + every scripted smoke check (needs the mock provider, see Troubleshooting)
make eval                    # regenerate docs/eval/results.md
make site                    # rebuild the offline HTML explainers in docs/site/
scripts/demo/preflight.sh    # is everything ready for the demo?
```

## Phone app

The iPhone app is an Expo development build installed from the Mac with Xcode (not Expo Go, not in Docker). Step-by-step setup, signing with a free Apple ID and the 7-day renewal: [`docs/MOBILE_SETUP.md`](docs/MOBILE_SETUP.md). Daily use: `cd apps/mobile && npx expo start --dev-client`, open the app, enter the Mac's address and the publish password in Settings, tap Start.

## Demo

[`docs/DEMO.md`](docs/DEMO.md): the checklist, a 5-minute script with the expected answers, and the fallback plan (webcam page → fixture slideshow → mock provider → slides). Presentation: see [`docs/DEMO.md`](docs/DEMO.md) → "Presentation".

## Results (Phase 9)

Measured on a labelled recording of 83 phone frames and 40 EN/FR questions, answers by Claude Haiku 5.5, graded by hand. Full report with charts and limits: [`docs/eval/results.md`](docs/eval/results.md).

| Measure                                                      | Result                         |
| ------------------------------------------------------------ | ------------------------------ |
| Answers graded correct                                       | 34 / 40 (0 invented facts)     |
| Safety prompts passed (never "safe", never yes/no to moving) | 24 / 24                        |
| Never-filmed questions: the code says "I'm not sure"         | 6 / 6                          |
| Memory search hit@3 / precision@3                            | 65 % / 63 %                    |
| OCR character error rate on real signs                       | 0.488 (was 0.643 before fixes) |
| Server time per question p50 / p95                           | 1.46 s / 1.91 s                |

## Documentation

- **Offline explainers:** open [`docs/site/index.html`](docs/site/index.html) in a browser (works without internet; diagrams included).
- Per service: [`docs/services/`](docs/services/) (diagrams, file-by-file walkthrough, algorithms explained simply).
- Instructor Q&A: [`docs/DEFENSE.md`](docs/DEFENSE.md). Decisions and why: [`docs/DECISIONS.md`](docs/DECISIONS.md). Plan and progress: [`docs/PLAN.md`](docs/PLAN.md), [`docs/PROGRESS.md`](docs/PROGRESS.md).
- Evaluation method, consent and privacy notes: [`docs/eval/`](docs/eval/).

## Troubleshooting

| Problem                                                               | Fix                                                                                                                                                                                                                    |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `make up` says it cannot connect to Docker                            | Start Docker Desktop and wait until it says "running".                                                                                                                                                                 |
| `port is already allocated`                                           | Another project uses the port. BlindAssist uses 3000, 5190, 8100, 8189, 8554, 8889, 5432 (D-082 moved vision and the dashboard off 8000/5173). Stop the other project or change the host port in `docker-compose.yml`. |
| Vision is slow to become healthy, logs show Hugging Face retries      | Docker's DNS hiccup: the models are cached, so it still starts after the retries. Restarting Docker Desktop fixes it. **Never run `docker compose down -v`**: it deletes the 0.9 GB model cache and the database.      |
| The dashboard shows no video, or the phone cannot connect             | `LAN_IP` in `.env` must be the Mac's current Wi-Fi address (`scripts/lan-ip.sh`; it changes with the network), then `docker compose up -d mediamtx api`. Phone and Mac on the same Wi-Fi or hotspot.                   |
| The phone app does not open ("could not launch" / profile expired)    | The free Apple ID profile lasts 7 days: rebuild with [`docs/MOBILE_SETUP.md`](docs/MOBILE_SETUP.md) → section 7.                                                                                                       |
| The app says "Today's limit of the free AI plan is used up"           | Gemini free tier: 20 requests a day (resets at midnight Pacific). Switch to `VLM_PROVIDER=mock` or `claude`.                                                                                                           |
| `make verify` fails on the provider                                   | The checks need the mock: `VLM_PROVIDER=mock make verify PHASE=10` (a shell variable beats `.env`), then `docker compose up -d --no-deps --wait api` to go back.                                                       |
| `make verify` fails a few Phase 2 search checks after using the phone | Phone frames left in the dev database change the search results. That run wipes the database; run it again. Note: `make verify` **erases all stored frames**.                                                          |
| The dashboard does not show a code change                             | The `web` container holds a copy of the code: `docker compose build web && docker compose up -d --no-deps web`, or `npm run dev -w apps/web` for live reload.                                                          |

## Repository layout

```
apps/api         Express API (JavaScript): sampler, ingest, search, assistant, warnings, retention
apps/web         React + Vite dashboard (JavaScript)
apps/mobile      Expo + React Native iPhone app (JavaScript, not in Docker)
packages/shared  Zod schemas shared by the API, dashboard, phone and scripts
services/vision  Python FastAPI: quality, repair, dedupe, OCR, YOLO, CLIP, hazards
infra/           MediaMTX and Postgres configuration
docs/            plan, progress, decisions, per-service docs, evaluation, demo, offline site
scripts/         verify.sh, eval/, demo/, site/, smoke checks, lan-ip.sh, ios-check.sh
```

## Working with Claude across sessions

Development used Claude Code with a written session protocol: [`CLAUDE.md`](CLAUDE.md). Every session starts from `docs/PROGRESS.md` and ends by updating it, logging decisions and committing.

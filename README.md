# BlindAssist

An AI voice assistant "with eyes" for blind and visually impaired people. A phone camera streams live video over WebRTC; the user asks a question out loud; the system finds the relevant frames in a multimedia database, a vision-language model writes a short honest answer, and the phone speaks it. University project — _Multimedia Database and Image Processing_, Fall 2026/27.

> The assistant is a helper, not a replacement for a white cane or guide dog. It never says something is "safe" and says "I'm not sure" when evidence is weak.

## Status

See [`docs/PROGRESS.md`](docs/PROGRESS.md) (what is done / pending / next) and [`docs/PLAN.md`](docs/PLAN.md) (the full phase plan).

## Quickstart (servers)

Requirements: Docker Desktop (running), Node 22 (`nvm use`).

```bash
make up        # builds and starts postgres, mediamtx, vision, api, web (creates .env on first run)
make ps        # container status
make logs      # follow logs
make down      # stop everything
make verify PHASE=0   # lint + smoke checks for a phase
```

For live streaming, put the Mac's Wi-Fi address in `.env` (`LAN_IP=$(scripts/lan-ip.sh)`) and change `PUBLISH_PASS`, then `docker compose up -d mediamtx`. Phase 3 checks need ffmpeg on the Mac (`brew install ffmpeg`).

| Service       | URL                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| Web dashboard | http://localhost:5173                                                                                 |
| API health    | http://localhost:3000/health                                                                          |
| Vision health | http://localhost:8000/health                                                                          |
| MediaMTX      | http://localhost:8889/live/ (built-in player for the `live` stream; see `docs/services/streaming.md`) |

## Mobile app (iPhone)

Runs on the phone as an Expo development build, not in Docker. Exact steps will be in `docs/MOBILE_SETUP.md` (created in Phase 4).

## Repository layout

```
apps/api        Express API (JavaScript)
apps/web        React + Vite dashboard (JavaScript)
apps/mobile     Expo + React Native app (JavaScript)
packages/shared Zod schemas shared by the apps
services/vision Python FastAPI: image quality, OCR, detection, embeddings
infra/          MediaMTX and Postgres configuration
docs/           plan, progress, decisions, per-service docs, evaluation
scripts/        verify.sh, lan-ip.sh
```

## Working with Claude across sessions

Read [`CLAUDE.md`](CLAUDE.md). Every session starts from `docs/PROGRESS.md` and ends by updating it.

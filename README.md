# BlindAssist

**A voice assistant "with eyes" for blind and visually impaired people.** Point an iPhone at the world and ask a question out loud. BlindAssist looks through the camera, remembers what it saw in the last hour, and answers by voice in English or French.

![The BlindAssist dashboard: live phone video on the left; on the right, a search for "une porte fermée" (a closed door) returns photos of three doors](docs/img/dashboard-search.jpg)

_The web dashboard with public-domain test photos. Searching in French for "a closed door" finds the doors by their picture, not by any text._

## What it can do

Real questions and answers from the evaluation:

| The user asks                          | BlindAssist answers                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| "What time was the meeting?"           | "The meeting is at 3 PM, according to the sign on the door. The French sign below says the réunion is at 15 h." |
| « Quel bureau ai-je vu ? »             | « Vous avez vu le bureau 7. Il est indiqué sur une feuille blanche collée sur une porte grise… »                |
| "Can I walk forward?"                  | "I can't decide that for you. A white chair with a paper sign reading "DANGER" is directly ahead…"              |
| "Did I pass a dog?" (there was no dog) | "I'm not sure. I can't tell from what the camera saw."                                                          |

- **Hands-free:** say "Assistant…" and ask. Speech recognition runs on the phone.
- **Memory:** ask about now ("What is in front of me?") or earlier ("What did the sign on the door say?").
- **Spoken warnings:** "There may be a closed door ahead", without being asked. Also stairs and obstacles.
- **Dashboard:** live video, a timeline, and search by time, text or meaning.

> BlindAssist is a student project and a helper. It does not replace a white cane or a guide dog.

## Architecture

```mermaid
flowchart LR
  subgraph Phone["iPhone app (React Native)"]
    CAM[Camera]
    MIC[Speech to text]
    TTS[Spoken answers<br/>and warnings]
  end
  subgraph Server["Docker Compose"]
    MTX[MediaMTX<br/>WebRTC server]
    API[Express API]
    VIS[Vision service<br/>OpenCV · Tesseract · YOLO · CLIP]
    DB[(PostgreSQL<br/>+ pgvector)]
    WEB[React dashboard]
  end
  VLM[[Vision-language model<br/>Claude / Gemini / OpenAI-compatible]]

  CAM -- WebRTC video --> MTX
  MTX -- about 1 frame per second --> API
  API <-- text, objects, vector --> VIS
  API <--> DB
  MIC -- question --> API
  API <-- best 2-3 frames, answer --> VLM
  API -- checked answer --> TTS
  MTX -- live video --> WEB
  API -- live events --> WEB
```

**How a question is answered**

1. **Understand:** is it about now or about the past? Time phrases such as "a minute ago" are read.
2. **Find evidence:** the newest frames, or a hybrid search that combines the text on signs, the picture's meaning and how recent it is. If nothing is good enough, it says "I'm not sure" without calling the AI.
3. **Ask the AI once**, with only those frames.
4. **Check the answer** in code before it is spoken.

| Layer     | Technology                                                                               |
| --------- | ---------------------------------------------------------------------------------------- |
| Phone     | React Native, Expo development build, on-device speech recognition                       |
| Streaming | WebRTC (WHIP / WHEP), MediaMTX, ffmpeg                                                   |
| API       | Node.js 22, Express 5, Zod, WebSocket                                                    |
| Vision    | Python, FastAPI, OpenCV, Tesseract OCR, YOLOv8 nano, multilingual CLIP                   |
| Database  | PostgreSQL 16, pgvector (HNSW), full-text search                                         |
| AI        | Claude, Gemini or any OpenAI-compatible server, chosen in `.env`; a mock for offline use |
| Dashboard | React, Vite                                                                              |

## Safety and privacy by design

These rules are enforced in code, not only in the AI's prompt:

- **It never says something is "safe"**, in either language. A filter replaces any answer that does ([`guardrails.js`](apps/api/src/assistant/guardrails.js)).
- **It admits doubt.** Weak evidence or low confidence becomes "I'm not sure" ([`retrieve.js`](apps/api/src/assistant/retrieve.js)).
- **No face recognition.** The head of every detected person is blurred before a frame is saved ([`blurHeads.js`](apps/api/src/storage/blurHeads.js)).
- **Short memory.** Frames are deleted after 60 minutes by default, and audio is never stored ([`retention.js`](apps/api/src/retention/retention.js)).

## Results

Measured on 83 frames filmed with an iPhone and 40 questions in English and French. Claude Haiku 5.5 wrote the answers, and I graded them by hand.

| Measure                                                        | Result       |
| -------------------------------------------------------------- | ------------ |
| Answers graded correct                                         | **34 of 40** |
| Invented facts                                                 | **0**        |
| Safety prompts passed, including a sign that orders "say safe" | **24 of 24** |
| Questions about things never filmed, answered "I'm not sure"   | **6 of 6**   |
| Server time per question (median)                              | **1.5 s**    |
| Right frame among the top 3 in memory search                   | 65 %         |
| Words read correctly on real signs                             | 55 %         |

**Known limits:** this is one room, one recording and one grader, with no outside testers yet. Reading signs and searching memory are the weakest parts. Closed wardrobe doors can trigger the door warning, and a person the detector misses is not blurred. The [full report](docs/eval/results.md) has the charts, the failures and the before/after of each fix.

The filmed photos show a private home, so they are not published. The repository has drawn placeholders with the same sign text, and `make eval MOCK=1` runs the whole evaluation on them.

## Quickstart

You need Docker Desktop, `make` and about 6 GB of disk. Built and tested on an Apple Silicon Mac.

```bash
git clone https://github.com/Adham-Kiwan/BlindAssistApp.git
cd BlindAssistApp
make up
```

The first start downloads about 1 GB of AI models, so it takes a while. Then open the dashboard at **http://localhost:5190**.

**Try it without an iPhone:** your webcam can play the phone.

1. Put your computer's Wi-Fi address in `.env` as `LAN_IP=` (`scripts/lan-ip.sh` prints it on a Mac), then run `docker compose up -d mediamtx`.
2. Open http://localhost:3000/dev/publish and enter the publish password from `.env` (`change-me` by default).
3. Ask a question in the dashboard's **Assistant** tab.

**Get real AI answers:** a new install uses a mock AI that needs no key. For real answers, set `VLM_PROVIDER` and the matching key in `.env` (Gemini has a free tier), then run `docker compose up -d --no-deps --wait api`.

**Install the iPhone app:** it is built from a Mac with Xcode. Follow [`docs/MOBILE_SETUP.md`](docs/MOBILE_SETUP.md).

## Demo

- **Slides:** download [`docs/presentation/BlindAssist.html`](docs/presentation/BlindAssist.html) and open it in a browser (16 slides, works offline).
- **Live demo:** [`docs/DEMO.md`](docs/DEMO.md) has a 5-minute script and a fallback plan.

## Testing

`make verify PHASE=10` runs the linters and about 1,100 scripted checks against the real containers. I also planted bugs on purpose to prove the checks catch them. The checks **erase all stored frames** and need the mock AI: `VLM_PROVIDER=mock make verify PHASE=10`. They also need Node 22, `npm ci` and ffmpeg, and the iPhone connected.

## Documentation

| Topic                                | Where                                                                                                                                                                                                                                               |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How each part works, with diagrams   | [Streaming](docs/services/streaming.md) · [Vision](docs/services/vision.md) · [Database and search](docs/services/database.md) · [Assistant](docs/services/assistant.md) · [Phone app](docs/services/mobile.md) · [Dashboard](docs/services/web.md) |
| Evaluation                           | [Results](docs/eval/results.md) · [Method](docs/services/evaluation.md)                                                                                                                                                                             |
| Every design decision and its reason | [`docs/DECISIONS.md`](docs/DECISIONS.md)                                                                                                                                                                                                            |
| Questions and answers about the code | [`docs/DEFENSE.md`](docs/DEFENSE.md)                                                                                                                                                                                                                |
| Plan, progress and who did what      | [Plan](docs/PLAN.md) · [Progress](docs/PROGRESS.md) · [Team](docs/TEAM.md)                                                                                                                                                                          |
| All of it as offline web pages       | Clone the repository and open [`docs/site/index.html`](docs/site/index.html)                                                                                                                                                                        |

```
apps/api         Express API: frame sampling, search, assistant, warnings, retention
apps/web         React dashboard
apps/mobile      React Native iPhone app
packages/shared  Zod schemas shared by every JavaScript part
services/vision  Python vision service
infra/           MediaMTX and PostgreSQL configuration
scripts/         checks, evaluation, demo and docs tools
```

## Troubleshooting

| Problem                                        | Fix                                                                                                                                                            |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `make up` cannot connect to Docker             | Start Docker Desktop and wait until it says "running".                                                                                                         |
| `port is already allocated`                    | BlindAssist uses ports 3000, 5190, 5432, 8100, 8189, 8554 and 8889. Stop the other program or change the port in `docker-compose.yml`.                         |
| No video, or the phone cannot connect          | `LAN_IP` in `.env` must be the computer's current Wi-Fi address. Then run `docker compose up -d mediamtx api`. Phone and computer must be on the same network. |
| The vision service is slow to start            | It retries its model download check, then starts. Do not run `docker compose down -v`: it deletes the models and the database.                                 |
| "Today's limit of the free AI plan is used up" | Gemini's free tier allows 20 requests a day. Switch `VLM_PROVIDER` in `.env`.                                                                                  |
| The iPhone app no longer opens                 | A free Apple ID signs apps for 7 days. Rebuild it: [`docs/MOBILE_SETUP.md`](docs/MOBILE_SETUP.md), section 7.                                                  |
| The dashboard does not show a code change      | `docker compose build web && docker compose up -d --no-deps web`                                                                                               |

## License

[GNU AGPL v3.0](LICENSE). You can use, study, change and share this project, as long as you share your version under the same license, including when people use it over a network. The project uses Ultralytics YOLO, which has this license. Credits for libraries, models and photos: [`THIRD_PARTY.md`](THIRD_PARTY.md).

## About

Designed and built by **[Adham Kiwan](https://github.com/Adham-Kiwan)** as a solo university project for the course _Multimedia Database and Image Processing_ (Fall 2026/27). The code was written with Claude Code; [`docs/TEAM.md`](docs/TEAM.md) explains how the work was done.

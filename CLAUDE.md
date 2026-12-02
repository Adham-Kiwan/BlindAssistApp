# BlindAssist — instructions for every Claude session

University project: an AI voice assistant "with eyes" for blind users (phone camera → WebRTC → server → multimedia DB → spoken answers). Solo developer, works in batches (a full day, then days off), so **every session must be able to pick up where the last one stopped**.

## Session protocol (follow exactly)

1. **Start:** read `docs/PROGRESS.md` (status board + "Next up"), then the matching phase in `docs/PLAN.md`, then `docs/DECISIONS.md`. Do not re-debate a logged decision; if you must change one, log it in `docs/DECISIONS.md` first and tell the user.
2. Work on **one task at a time**, in the order of "Next up". Tell the user which task ID you are on.
3. **A task is done only when its "verified by" check passes.** Never tick a box you did not verify. Never skip or weaken a failing check.
4. **Commit is always the last step of every task** (D-025): verify passes → docs updated → PROGRESS ticked → `git add` + `git commit -m "<task ID>: <what changed> — <verify result>"`. Do this even when the session continues with the next task. Never end a task or a session with uncommitted work.
5. **End of session / before stopping:** run `make verify PHASE=<n>` for the current phase, update `docs/PROGRESS.md` (tick tasks, refresh "Next up", "Blockers / needs user", "Last session"), append an entry to `docs/SESSION_LOG.md`, and **commit as the final step**. At the end of a phase: commit, tag `phase-<n>`, push `main` and the tag.
6. If something needs the user (password, account, physical phone action), put it in "Blockers / needs user" with the exact command or steps.

## Non-negotiable product rules (from the brief)

- The assistant **never says something is "safe"** (any language) and says "I'm not sure" when evidence is weak. Enforced in code (guardrails), not only in the prompt.
- **No face recognition**, ever. Detecting a "person" object class is fine. The head area of every detected person is blurred before a frame is saved (D-094, `apps/api/src/storage/blurHeads.js`); keep it.
- Keep only what is needed; old frames are deleted by the retention job. Do not store audio. Test only with people who agree.
- Languages: **English and French only.**

## Stack (decisions are in `docs/DECISIONS.md`)

- Streaming: **WebRTC** — phone publishes via WHIP to **MediaMTX**; dashboard plays via WHEP; API samples frames with ffmpeg from MediaMTX's RTSP output.
- API: **Express, JavaScript (ES modules), no TypeScript.** Types via JSDoc; **Zod** validates data at every boundary.
- Web: React + Vite, JavaScript. Mobile: Expo **dev build** (not Expo Go) + React Native, JavaScript. Mobile is NOT in the root npm workspaces and NOT in Docker.
- Vision: Python FastAPI service (OpenCV, Tesseract, YOLO nano, multilingual CLIP). DB: PostgreSQL + pgvector.
- AI answers behind a `VlmProvider` interface (Gemini default, Claude, OpenAI-compatible, mock) chosen in `.env`.
- Node 22 LTS (`.nvmrc`). Docker Desktop must be running for `make up`.
- **No unit-test suites** (user decision). Quality comes from scripted smoke checks (`make verify`), fixtures with expected results, Zod validation, linting, and the Phase 9 evaluation.

## Code and documentation rules

- The user must be able to **read and explain every line to an instructor.** Small files, one job each, plain names, comment the _why_, no clever abstractions or unexplained libraries.
- **No code without its documentation.** For each service, keep `docs/services/<service>.md` current: Mermaid diagrams (data flow / sequence / schema), a file-by-file walkthrough, and the algorithms explained simply. Add likely instructor questions + short answers to `docs/DEFENSE.md`. Use `docs/services/_TEMPLATE.md`.
- Phase 10 turns the docs into offline HTML explainers in `docs/site/`.
- Keep secrets out of git (`.env` is ignored; `.env.example` has placeholders only).

## Commands

- `make up` / `make down` / `make logs` / `make ps` — all servers in Docker (copies `.env.example` to `.env` on first run).
- `make verify PHASE=<n>` — lint + scripted smoke check for a phase (exit code ≠ 0 means fail).
- `make eval` — regenerates evaluation numbers (Phase 9).
- Mobile (host, not Docker): see `docs/MOBILE_SETUP.md` (created in Phase 4).

## Where things are

`docs/PROGRESS.md` status · `docs/PLAN.md` phases · `docs/DECISIONS.md` decisions · `docs/SESSION_LOG.md` history · `docs/DEFENSE.md` instructor Q&A · `docs/services/` per-service docs · `apps/` api, web, mobile · `services/vision` Python · `packages/shared` Zod schemas · `infra/` MediaMTX + Postgres config · `scripts/` helpers.

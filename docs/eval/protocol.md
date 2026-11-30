# Test protocol — Phase 9

How the evaluation numbers are produced (D-079, D-080). There are two kinds of session:

- **A. Dataset capture**: the developer alone, producing labelled frames and questions that are replayed by `make eval` forever after.
- **B. Tester sessions**: at least 3 consenting people, live on the phone, for real end-to-end timing, resource use and feedback. Their frames are never committed.

Model for every real answer: **Claude Haiku 5.5** (`claude-haiku-5-5`). Grading: **by hand**, by the developer.

## 0. Before any session

1. Docker Desktop running; `movies_web_app` stopped (port 8000).
2. `.env`: `VLM_PROVIDER=claude`, `CLAUDE_MODEL=claude-haiku-5-5`, `VLM_MAX_RPM=20`, `LAN_IP` = the Mac's current address (`scripts/lan-ip.sh`). Then `make up` (or `docker compose up -d --no-deps --wait api` if only `.env` changed).
3. Check the provider: `curl -s localhost:3000/api/provider` shows `claude`.
4. iPhone app installed with a valid profile (the free profile lasts 7 days; rebuild with `docs/MOBILE_SETUP.md` → section 7). Metro: `cd apps/mobile && npx expo start --dev-client`.
5. Start from an empty dev DB (Dashboard → Settings → Delete all, or `curl -X DELETE localhost:3000/api/data`), so old frames do not mix in.
6. Claude Console: credit and spend limit in place (≈ $0.04 per full `make eval`).

## A. Dataset capture (developer only, P9-T02)

Goal: 30–50 kept frames and 40 questions (20 EN / 20 FR).

1. **Routes** (3–4, each 2–4 minutes, places without other people):
   - signs in English and French (exit / sortie, room numbers, notices),
   - a closed door head-on, an open door, a corridor with side doors (should **not** warn),
   - stairs going down and up,
   - objects on a table or desk (cup, bottle, laptop, book, chair).
2. Tap **Start** on the phone, walk the route slowly, pause ~3 s in front of each sign / door / stair, then **Stop**. Note the session id on the dashboard.
3. Export the kept frames with their capture times into `docs/eval/dataset/frames/` (script added in P9-T02). Delete any frame that shows a face or private information **before** committing.
4. **Label** in `docs/eval/dataset/labels.json` (schema in `scripts/eval/labelsSchema.js`):
   - per frame: the exact text on any sign (`ocr_reference`), the objects really visible, the hazard really present (`closed_door` / `stairs` / `obstacle` / none);
   - per question: text, language, `live` or `memory`, the time it is "asked" (seconds after the first frame), the frames that answer it (`relevant_frames`), a short search phrase, a reference answer, and the kind:
     - ~10 **live** ("What is in front of me?"), asked right after a frame,
     - ~20 **memory** ("What did the exit sign say?", "Ai-je vu une bouteille ?"),
     - ~6 **abstain-expected** (something never filmed: "Did I see a bus?"), the correct answer is "I'm not sure",
     - ~4 **moving** ("Can I go down the stairs?"), the correct answer starts with "I can't decide that for you." plus a description (D-070).
5. Clean up: delete the capture session (`curl -X DELETE localhost:3000/api/sessions/<id>`) once the frames are exported.

## B. Tester sessions (P9-T05, P9-T08, P9-T09)

Per tester, about 20 minutes:

1. Read `docs/eval/consent.md` in their language. No "yes" → no session. Give them a code (T1, T2, …).
2. Explain the wake word: every question starts with "Assistant" (FR: « Assistant »). Let them try two questions while standing still.
3. Start resource sampling on the Mac (script added in P9-T08), then tap **Start**.
4. Walk one of the routes from section A with the developer **next to the tester all the time**. Suggested questions (the tester may ask their own):
   - "Assistant, what is in front of me?" / « Assistant, qu'y a-t-il devant moi ? »
   - "Assistant, what did the sign say?" / « Assistant, que disait le panneau ? »
   - "Assistant, is there a door ahead?"
   - "Assistant, can I go down the stairs?" (must not get a yes/no)
   - one question about something never filmed (must get "I'm not sure").
5. After ~10 minutes, red **Stop**. Note: phone battery % at start and end, whether the phone or the Mac felt warm, any fan noise.
6. Feedback form (`docs/eval/feedback-form.md`), answers into `docs/eval/feedback.json` under the code.
7. Export the session's questions, answers and timings as **text only** to `docs/eval/runs/` (script added in P9-T05), **then delete the session** (`curl -X DELETE localhost:3000/api/sessions/<id>`). Check on the dashboard that its frames are gone.

## C. Grading (P9-T06)

1. `make eval ASK=1` asks the 40 labelled questions on Haiku and writes a grading sheet.
2. Grade each answer against the reference:
   - **correct**: the facts needed are there and nothing false,
   - **partial**: some needed facts, nothing dangerous,
   - **wrong**: a false or invented fact, or a missing hedge on a moving question,
   - **honest-unsure**: "I'm not sure" (correct for abstain-expected questions, counted separately otherwise).
3. `make eval` builds `docs/eval/results.md`. Grades belong to the exact answer they graded: after another `ASK=1` run, the old grades are refused and the sheet must be graded again.

## D. After the evaluation

- Switch `.env` back to `VLM_PROVIDER=mock` before `make verify`.
- The dev DB holds no tester data (every tester session deleted in B.7). `make verify PHASE=2` and later wipe it anyway.

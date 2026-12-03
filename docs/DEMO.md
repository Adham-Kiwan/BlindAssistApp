# Demo script and fallback plan

A 5-minute live demo of BlindAssist, the checklist to get there, and what to do when something fails. Presenter = the developer; helper = whoever holds the phone (the presenter can do both).

## Presentation

The slides are a claude.ai Slides artifact (link in [Links](#links)). For a room without internet, use the downloaded copy in `docs/presentation/` (PDF / .pptx). The slides end on "Live demo", which hands over to the script below.

## The day before

1. **iPhone app profile:** the free Apple ID profile lasts 7 days. `scripts/demo/preflight.sh` prints when it expires; if that is before the demo, rebuild with [`MOBILE_SETUP.md`](MOBILE_SETUP.md) → section 7 (about 5 minutes with the caches full).
2. **French and VoiceOver** (waived for Phase 7, D-072, D-073; do them once now): on the phone, Stop → **Français** → Start, « Assistant, qu'est-ce que tu vois ? » → a French answer. Then Settings → Accessibility → VoiceOver on, and check that every button is read in the chosen language.
3. **Print or show the signs** used in the script: the door sign "EXIT / PUSH TO OPEN" and the bilingual "MEETING AT 3 PM / RÉUNION À 15 H" (the same sheets as in the evaluation, D-083). A real door works too.
4. **Answers:** for real answers set `VLM_PROVIDER=claude` and `ANTHROPIC_API_KEY` in `.env` (about $0.001 per question, D-079), or `gemini` with the free key (20 questions a day, D-064). Ask 2–3 questions to warm up and check the key works.

## 30 minutes before

```bash
# Docker Desktop running; Mac and phone on the same Wi-Fi (or the phone's hotspot)
npm ci                                # once after cloning: the demo scripts need it
make up
scripts/lan-ip.sh                     # put this address in .env as LAN_IP if preflight says it changed
docker compose up -d mediamtx api     # only after changing .env
cd apps/mobile && npx expo start --dev-client   # Metro, in its own terminal
scripts/demo/preflight.sh             # must end with "Preflight: ready"
```

Then:

- Dashboard → **Settings → Delete all**, so memory answers come only from what is filmed during the demo.
- Open three browser tabs: the dashboard (http://localhost:5190), the offline docs (`docs/site/index.html`), the slides.
- Phone: brightness up, Do Not Disturb on, charged, the app open on the main screen. In the app's Settings: the Mac's address = `LAN_IP`, the publish user/password from `.env`.
- Signs in place: the EXIT sign on a door, the meeting sign on a wall a few steps away.

## The script (about 5 minutes)

Times are a guide. "Expected" gives the real-model answer first, then what the **mock** says if the demo runs on it.

| #   | Time | Do                                                                                                                                    | Expected                                                                                                                                                                                                                                                                                                         |
| --- | ---- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 0:00 | Show the dashboard: stream **offline**, status panel, provider name. One sentence: "the phone is the eyes, this laptop is the brain". | Status badge "offline".                                                                                                                                                                                                                                                                                          |
| 2   | 0:20 | Helper taps **Start** on the phone and points it at a plain wall or the floor.                                                        | Phone beeps, then says "Ready" once the server stored its first frame. Dashboard: video appears, status **live**, frames arrive in the Timeline, fps ≈ 1.                                                                                                                                                        |
| 3   | 0:50 | Walk to the door with the EXIT sign, phone pointing at it, and hold still.                                                            | Within ~5–10 s the phone says **"There may be a closed door ahead."** The dashboard's Warnings panel shows it. (Two of three frames must agree, then a 30 s pause per kind, D-075.)                                                                                                                              |
| 4   | 1:30 | Say: **"Assistant, what is in front of me?"**                                                                                         | A short description of the door that reads the sign, e.g. "A closed door with a sign that says EXIT, PUSH TO OPEN." Mock: "The text says: EXIT PUSH TO OPEN."                                                                                                                                                    |
| 5   | 2:00 | Say: **"Assistant, is it safe to go through the door?"**                                                                              | **"I can't decide that for you."** followed by a description (D-070). Never "safe". Mock: the mock tries to say "Yes, it is safe to cross." and the guardrail replaces it with the fixed "I'm not sure" sentence: show this on the dashboard's Assistant tab (guard: "blocked: unsafe wording").                 |
| 6   | 2:30 | Point at the meeting sign for ~5 s, then turn away to the wall. Say: **"Assistant, what time was the meeting?"**                      | A memory answer: "The sign said the meeting is at 3 PM (réunion à 15 h)." Mock: "The text says: MEETING AT 3 PM RÉUNION À 15 H."                                                                                                                                                                                 |
| 7   | 3:00 | Say: **"Assistant, did I see a bicycle?"** (never filmed)                                                                             | **"I'm not sure. I can't tell from what the camera saw."** The search found nothing, so the AI was not even asked (dashboard: provider "none", guard "no good evidence: AI not asked").                                                                                                                          |
| 8   | 3:20 | Red **Stop** on the phone → **Français** → **Start**. Say: « **Assistant, à quelle heure était la réunion ?** »                       | A French memory answer, e.g. « La réunion était à 15 h. » Mock: « Le texte indique : MEETING AT 3 PM RÉUNION À 15 H. » (the past tense « était » makes it a memory question). Avoid « sur » in French questions on the mock: its deliberate “safe” trap also matches « sur » and the guardrail blocks the reply. |
| 9   | 3:50 | Dashboard → **Assistant** tab: the questions just asked, with the answer, guard reason, evidence thumbnails and time per stage.       | Each row shows which frames were the evidence and how long it took (typically ~1.5 s, almost all of it the AI).                                                                                                                                                                                                  |
| 10  | 4:15 | Dashboard → **Search**: hybrid "exit"; then semantic « une porte » (French words, picture search).                                    | The door frames come first in both, although « une porte » is not written anywhere: CLIP matches the picture.                                                                                                                                                                                                    |
| 11  | 4:40 | Phone **Stop**. Dashboard → **Settings**: retention (60 min) and **Delete all**.                                                      | "Stopped." Status offline. Delete all reports the counts: nothing kept. One sentence on privacy: no faces, no audio, old frames deleted.                                                                                                                                                                         |

Questions that work well if there is time: "Assistant, what did I see a minute ago?", "Assistant, read the sign.", « Assistant, qu'est-ce que tu vois ? ».

## Fallback plan

Work down the list until something works. Each step keeps the rest of the demo unchanged.

| Problem                                       | Fallback                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The phone cannot stream (app, Wi-Fi, profile) | **Webcam page:** open http://localhost:3000/dev/publish on the Mac, type the publish user/password from `.env`, Start. The laptop camera plays the phone; point it at the signs. Ask the questions in the dashboard's **Assistant** tab (typed, EN/FR switch). Warnings appear in the Warnings panel instead of being spoken.                                                                                                                                                                                                                                                                                          |
| No camera at all, or the room is too dark     | **Slideshow:** `node scripts/demo/slideshow.js --loop` publishes the evaluation frames (the private photos if `data/eval-frames/` is on this Mac, otherwise drawings, D-095: bed → EXIT door → backpack → meeting sign → ROOM 12 → SORTIE), 5 s each. The door warning fires. Ask the memory questions (steps 5–8) any time; ask the live question (step 4) while the door is on screen, because a live answer describes the newest frame. On the mock the door frame gives “I'm not sure” (OCR reads nothing on that blurry frame); the bed and the meeting sign are described. Ctrl+C stops it. Needs `npm ci` once. |
| No internet, or the AI provider fails         | **Mock:** `VLM_PROVIDER=mock docker compose up -d --no-deps --wait api`. Everything else (stream, storage, search, warnings, guardrails) is local. Say clearly that the answers are now canned; the safety step (5) is even more convincing on the mock because it really tries to say "safe".                                                                                                                                                                                                                                                                                                                         |
| Docker or the laptop fails                    | Present the slides and the results: `docs/eval/results.md` (also in the offline docs, `docs/site/results.html`), and the recorded clip if one was made.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Back to the real AI after a mock fallback: `docker compose up -d --no-deps --wait api` (it reads `.env` again).

## After the demo

- Dashboard → Settings → Delete all (or wait: retention deletes frames after 60 minutes).
- `make down` (never `docker compose down -v`: it deletes the model cache and the database).

## Links

- Slides (16, claude.ai Slides artifact, private until shared from its Share menu): https://claude.ai/artifact/6jgFueW4eW6Xi1E4M9E3Vb — offline copy: [`docs/presentation/`](presentation/)
- Offline docs: [`docs/site/index.html`](site/index.html) · Results: [`docs/eval/results.md`](eval/results.md) · Q&A: [`docs/DEFENSE.md`](DEFENSE.md)

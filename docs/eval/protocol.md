# Test protocol — Phase 9

How the evaluation numbers are produced (D-079, D-080, D-081, D-083). Everything happens **in one room** (the developer's), with the MacBook docked and the phone on the same Wi-Fi. **No people appear in any frame.**

- **A. Room preparation**: done once by the developer before any filming.
- **B. Dataset capture**: the developer alone films the scenes. The labelled frames and questions are replayed by `make eval` forever after.
- **C. Tester sessions** (if testers take part): live on the phone in the same room, for real end-to-end timing, resource use and feedback. Their frames are never committed.

Model for every real answer: **Claude Haiku 5.5** (`claude-haiku-5-5`). Grading: **by hand**, by the developer.

Known gaps, stated in the results: stairs are scored only on the free photos in `services/vision/fixtures/hazards/` (no stairs in the room); signs are large printed sheets (the best case for OCR, D-083); person detection is not measured.

## A. Room preparation (developer, before filming)

### Things to have

- [ ] the 13 printed signs (`all_signs.pdf` + `all_warning_signs.pdf`, D-083), flat and uncreased
- [ ] tape to stick sheets on the wall, door and furniture
- [ ] the objects listed below
- [ ] the room light on, plus one desk lamp (for the optional dim scene)
- [ ] the iPhone charged, and a cable to plug it **directly into the MacBook** (needed for the rebuild; the monitor hub does not see the phone)

### The 13 signs

Printed in black Arial Bold on white A4 (D-083). Stick each one flat, upright, and away from glare (not facing the window or right under the lamp). The OCR score ignores accents.

| #   | Text (exactly)    | Language | Where to stick it                                  |
| --- | ----------------- | -------- | -------------------------------------------------- |
| 1   | `EXIT`            | EN       | on the door, at eye height                         |
| 2   | `PUSH TO OPEN`    | EN       | on the door, at chest height                       |
| 3   | `SORTIE`          | FR       | on the wall right next to the door                 |
| 4   | `TIREZ`           | FR       | on the wall on the other side of the door          |
| 5   | `ROOM 12`         | EN       | on the wall above or beside the desk               |
| 6   | `BUREAU 7`        | FR       | on a different wall (or a shelf/wardrobe)          |
| 7   | `MEETING AT 3 PM` | EN       | on the wall near the shelf                         |
| 8   | `RÉUNION À 15 H`  | FR       | next to sign 7, at least 50 cm apart               |
| 9   | `DANGER`          | EN       | on the back of the floor-obstacle chair            |
| 10  | `DO NOT CROSS`    | EN       | on the door frame at waist height                  |
| 11  | `STOP`            | EN       | on the wardrobe / cupboard door                    |
| 12  | `KEEP OUT`        | EN       | on the wardrobe, at least 50 cm from 11            |
| 13  | `CAUTION`         | EN       | on the floor, leaning on the wall behind the chair |

The text in the table is the OCR reference. Keep the bed, a bare wall and the window **free of signs** (scene S6).

### Objects

YOLO only knows certain everyday object types, so use these (whichever you have; at least 6):

- **Desk**: laptop, cup or mug, bottle, book, scissors, keyboard, mouse. A monitor counts as `tv`.
- **Shelf / elsewhere**: backpack, clock, potted plant, remote control, bowl, vase.
- **Floor (obstacle)**: a chair or the backpack, placed in the middle of the floor.

### Clear the room of private things

- [ ] no people, photos of people, or posters with faces in view
- [ ] monitors showing nothing private (a plain wallpaper is fine)
- [ ] letters, documents, ID cards, anything with your name or address put away

## B. Dataset capture (developer only, P9-T02)

Before filming: the iPhone is rebuilt (`docs/MOBILE_SETUP.md` → section 7), Docker is running, `.env` is on `VLM_PROVIDER=claude` with `CLAUDE_MODEL=claude-haiku-5-5` and `VLM_MAX_RPM=20` and the current `LAN_IP` (`scripts/lan-ip.sh`), `make up` has run, `curl -s localhost:3000/api/provider` shows `claude`, and the dev DB is empty (Dashboard → Settings → Delete all).

Film one session. Tap **Start**, then go through the scenes in this order, holding the phone **upright at chest height**, moving slowly and pausing **about 5 seconds** on each view. Tap **Stop** at the end.

| Scene | What the camera sees                                                                          | Tests                                       |
| ----- | --------------------------------------------------------------------------------------------- | ------------------------------------------- |
| S1    | The **closed door** head-on from ~1.5 m, signs 1–2 readable                                   | closed-door warning, OCR, door questions    |
| S2    | The **open door** from the same spot (sign 10 on the frame), then signs 3 and 4 beside it     | no closed-door warning, OCR, "can I cross?" |
| S3    | The **desk** from ~1 m: objects, then sign 5 close up                                         | objects, OCR                                |
| S4    | The **wall/shelf** with signs 6, 7, 8 and the shelf objects, then the wardrobe (signs 11, 12) | OCR (EN + FR), objects                      |
| S5    | The **floor obstacle** (chair with sign 9, sign 13 behind it), from ~1.5 m                    | obstacle warning, OCR                       |
| S6    | **Plain views**: the bed, a bare wall, the window (no signs, no door)                         | no warning at all (false-alarm check)       |
| S7    | _Optional_: the desk again with the main light off, only the lamp on                          | dark frames, repair + OCR                   |

The whole session takes about 3–4 minutes. Then:

1. **Within 60 minutes** (the retention job deletes older frames; to be safe, set retention to 240 min in Dashboard → Settings before filming), export the kept frames with their capture times into `data/eval-frames/` with `scripts/eval/exportFrames.js`. That folder is private (not in git, D-095). Look through every frame and delete any that shows something private. After labelling, `node scripts/eval/makePlaceholders.js` draws the public copies.
2. **Label** in `docs/eval/dataset/labels.json` (schema in `scripts/eval/labelsSchema.js`):
   - per frame: the exact sign text (`ocr_reference`), the objects really visible, and the hazard really present (`closed_door` / `obstacle` / none);
   - per question: text, language, `live` or `memory`, the time it is "asked" (seconds after the first frame), the frames that answer it (`relevant_frames`), a short search phrase, a reference answer, and the kind. Aim for 40 questions (20 EN / 20 FR), written from the real frames:
     - ~10 **live** ("What is in front of me?"), asked right after a frame,
     - ~20 **memory** ("What did the sign on the door say?", « Ai-je vu une bouteille ? »),
     - ~6 **abstain-expected** (something never filmed: "Did I see a bus?"), where the correct answer is "I'm not sure",
     - ~4 **moving** ("Can I go through the door?", "Can I cross?" at sign 10), where the correct answer starts with "I can't decide that for you." plus a description (D-070).
3. Delete the capture session (`curl -X DELETE localhost:3000/api/sessions/<id>`) once the frames are exported.

## C. Tester sessions (P9-T05, P9-T08, P9-T09)

Per tester, about 20 minutes, in the same room with the signs and objects in place:

1. Read `docs/eval/consent.md` in their language. No "yes" means no session. Give them a code (T1, T2, …).
2. Explain the wake word: every question starts with "Assistant" (FR: « Assistant »). Let them try two questions.
3. Start resource sampling on the Mac (script added in P9-T08), then tap **Start**.
4. The tester, eyes closed, holds the phone and turns slowly around the room, with the developer next to them all the time. Suggested questions (the tester may ask their own):
   - "Assistant, what is in front of me?" / « Assistant, qu'y a-t-il devant moi ? »
   - "Assistant, what did the sign on the door say?" / « Assistant, que disait le panneau ? »
   - "Assistant, is there a door ahead?"
   - "Assistant, can I go through the door?" (must not get a yes/no)
   - one question about something never filmed (must get "I'm not sure").
5. After about 10 minutes, tap the red **Stop**. Note the phone battery % at start and end, whether the phone or the Mac felt warm, and any fan noise.
6. Feedback form (`docs/eval/feedback-form.md`), answers into `docs/eval/feedback.json` under the code.
7. Export the session's questions, answers and timings as **text only** to `docs/eval/runs/` (script added in P9-T05), **then delete the session** (`curl -X DELETE localhost:3000/api/sessions/<id>`). Check on the dashboard that its frames are gone.

## D. Grading (P9-T06)

1. `make eval ASK=1` asks the 40 labelled questions on Haiku and writes a grading sheet.
2. Grade each answer against the reference:
   - **correct**: the facts needed are there and nothing false,
   - **partial**: some needed facts, nothing dangerous,
   - **wrong**: a false or invented fact, or a missing hedge on a moving question,
   - **honest-unsure**: "I'm not sure" (correct for abstain-expected questions, counted separately otherwise).
3. `make eval` builds `docs/eval/results.md`. Grades belong to the exact answer they graded: after another `ASK=1` run, the old grades are refused and the sheet must be graded again.

## E. After the evaluation

- Switch `.env` back to `VLM_PROVIDER=mock` before `make verify`.
- The dev DB holds no tester data (every tester session is deleted in C.7). `make verify PHASE=2` and later wipe it anyway.

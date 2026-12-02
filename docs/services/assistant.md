# Assistant (AI answers)

> Status: **Phase 6 complete** (P6-T01…T14), verified in one final test (D-060): `make verify PHASE=6` 837 PASS / 0 FAIL, 8 planted faults each caught, real Gemini (`gemini-2.5-flash`) answering EN/FR in 1.3–3.2 s, and a by-eye check with the iPhone stream (D-063). Latency and accuracy numbers come in Phase 9.

## What it does (2–3 sentences)

The assistant answers a spoken or typed question ("What was written on the door a minute ago?", "Qu'est-ce qu'il y a devant moi ?") using **only** what the camera saw. It finds the few stored frames that fit the question, sends them to **one** AI call, and then checks the reply **in code**: an answer that says "safe", sounds unsure or cites no real frame is replaced by a fixed "I'm not sure". Every answer is logged in `qa_log` with its timings, and the dashboard shows it.

## Where it sits (diagram)

```mermaid
flowchart LR
  Phone[Phone / dashboard] -- "POST /api/ask<br/>text or audio" --> Ask[routes/ask.js]
  Ask -- audio only --> STT[transcribe.js<br/>Gemini speech-to-text]
  Ask --> Q[askQuestion.js]
  Q --> P[timeWindow.js + intent.js]
  Q --> R[retrieve.js]
  R --> DB[(PostgreSQL + pgvector<br/>frames)]
  R --> V[vision /embed-text<br/>CLIP text vector]
  Q --> AI[providers/<br/>gemini · claude · openai · mock]
  Q --> G[prompt.js + guardrails.js]
  Ask --> Log[(qa_log)]
  Ask -- qa_answered --> WS[/ws → dashboard/]
```

## Main flow (sequence diagram)

```mermaid
sequenceDiagram
  participant U as Phone / dashboard
  participant A as routes/ask.js
  participant Q as askQuestion.js
  participant R as retrieve.js
  participant DB as PostgreSQL
  participant M as AI provider
  participant G as guardrails.js
  U->>A: POST /api/ask {question, lang}
  A->>Q: askQuestion()
  Q->>Q: parse: time window + live/memory
  Q->>R: retrieveEvidence()
  R->>DB: newest frames (live) or hybrid search (memory)
  DB-->>R: up to 2–3 frames
  alt evidence is weak (no frame, too old, too dissimilar)
    Q-->>A: "I'm not sure" (guard = abstained, provider = none)
  else evidence found
    Q->>M: ONE call: rules + question + frame labels + JPEGs
    M-->>Q: {"answer", "confidence", "evidence_frame_ids"}
    Q->>G: applyGuardrails()
    G-->>Q: answer, or "I'm not sure" (banned phrase / low confidence / no evidence)
  end
  A->>DB: INSERT INTO qa_log (+ latency per stage)
  A-->>U: answer + evidence ids + guard + timings
  A--)U: qa_answered over /ws (dashboard history)
```

## How the answer is decided (guard flowchart)

```mermaid
flowchart TD
  S[Question] --> W{Evidence frames found?}
  W -- no --> AB["abstained → 'I'm not sure'<br/>(no camera → 'camera is not sending images')"]
  W -- yes --> C[One AI call with spacing + retries]
  C -- "429/5xx after 2 retries,<br/>timeout, missing key" --> BUSY["provider_busy → 'The assistant is busy'"]
  C -- "429 daily quota used up" --> DAY["daily_limit → 'Try again tomorrow'"]
  C -- reply --> J{Valid JSON shape?}
  J -- no --> NE1[no_evidence → 'I'm not sure']
  J -- yes --> B{Banned phrase?<br/>safe, sans danger, sûr…}
  B -- yes --> BP[banned_phrase → 'I'm not sure']
  B -- no --> CF{confidence ≥ ASK_MIN_CONFIDENCE?}
  CF -- no --> LC[low_confidence → 'I'm not sure']
  CF -- yes --> E{Cites a frame we sent?}
  E -- no --> NE2[no_evidence → 'I'm not sure']
  E -- yes --> OK[ok → the model's answer]
```

## File-by-file walkthrough

| File                                                  | Job                                                                        | Key idea                                                                                                                                                                                          |
| ----------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/routes/ask.js`                          | `POST /api/ask`: JSON or audio in, logged answer out                       | Audio stays in memory (multer memory storage, 2 MB cap), is transcribed, then forgotten. Logs, emits `qa_answered`, replies.                                                                      |
| `apps/api/src/routes/qa.js`                           | `GET /api/qa`, `POST /api/qa/:id/feedback`, `POST /api/qa/:id/timing`      | The dashboard's history and the 👍/👎 buttons. `timing` (P9-T05) stores the phone's own times (final transcript → reply, → voice starts) in `latency_ms` as `phone_to_reply` / `phone_to_speech`. |
| `apps/api/src/assistant/askQuestion.js`               | Runs one question: parse → retrieve → AI → guard                           | Only calls the other files in order and times each stage. Weak evidence returns before any AI call.                                                                                               |
| `apps/api/src/assistant/timeWindow.js`                | "a minute ago" / "il y a deux minutes" → from/to                           | An ordered table of regexes; first match wins; the phrase is cut out of the question before the search.                                                                                           |
| `apps/api/src/assistant/intent.js`                    | live or memory?                                                            | Time phrase or past-tense word (was, did, j'ai vu, était…) → memory; otherwise live.                                                                                                              |
| `apps/api/src/assistant/retrieve.js`                  | Chooses the evidence frames, or says "too weak"                            | Live: newest 1–2 frames of the stream, ≤ `LIVE_MAX_AGE_SECONDS` old. Memory: hybrid search on the question's content words.                                                                       |
| `apps/api/src/search/hybridSearch.js`                 | OCR text + CLIP picture search fused by rank (RRF)                         | Moved out of the `/api/search/hybrid` route so the Search tab and the assistant rank frames the same way.                                                                                         |
| `apps/api/src/assistant/prompt.js`                    | The one system prompt, frame labels, reading the JSON reply                | The label gives the model each frame's id, age, OCR text and objects. A reply that is not our shape becomes `null`, not a crash.                                                                  |
| `apps/api/src/assistant/guardrails.js`                | Product rules in code                                                      | EN/FR banned phrases, confidence floor, evidence ids must be frames we sent. Templates are checked against the list at startup.                                                                   |
| `apps/api/src/assistant/transcribe.js`                | Audio → text with Gemini (fallback for the phone)                          | Used only when the phone's own speech recognition fails (D-008). Nothing is stored.                                                                                                               |
| `apps/api/src/assistant/providers/index.js`           | The `VlmProvider` interface; picks one from `VLM_PROVIDER`                 | Every provider is `{ name, answer(request) → raw text }`.                                                                                                                                         |
| `apps/api/src/assistant/providers/http.js`            | The one JSON POST all real providers use                                   | Timeout `VLM_TIMEOUT_MS`; errors carry the HTTP status and Retry-After for the backoff.                                                                                                           |
| `apps/api/src/assistant/providers/callWithBackoff.js` | Free-tier protection                                                       | At most `VLM_MAX_RPM` calls per provider in any 60 s (retries count); on 429/5xx retry after 2 s, then 4 s, then give up (D-063).                                                                 |
| `apps/api/src/assistant/providers/answerSchema.js`    | Our JSON shape as a JSON Schema                                            | Passed to each provider's structured-output option.                                                                                                                                               |
| `apps/api/src/assistant/providers/gemini.js`          | Google Gemini (default)                                                    | `generateContent` with inline JPEGs and `responseSchema`.                                                                                                                                         |
| `apps/api/src/assistant/providers/claude.js`          | Anthropic Claude (`claude-haiku-5-5`)                                      | Messages API, base64 image blocks, `output_config.format` JSON schema, effort `low`.                                                                                                              |
| `apps/api/src/assistant/providers/openai.js`          | Any OpenAI-compatible server                                               | `/chat/completions` with `image_url` data URLs.                                                                                                                                                   |
| `apps/api/src/assistant/providers/mock.js`            | Free, deterministic stand-in for tests                                     | Describes the best frame's OCR text and objects, and is **careless on purpose**: it says "safe" so the guardrail check is real.                                                                   |
| `apps/api/src/db/qaRepo.js`                           | SQL for `qa_log`                                                           | Insert, list newest first, set feedback, add the phone's timing (jsonb `                                                                                                                          |     | ` merge). Converts pg's bigint strings to numbers. |
| `apps/api/migrations/005_qa_log_assistant.sql`        | Adds `intent` and `guard` to `qa_log`                                      | So the history and the evaluation can say why each answer is what it is.                                                                                                                          |
| `apps/api/migrations/006_qa_log_daily_limit.sql`      | Allows the guard reason `daily_limit`                                      | Replaces the CHECK constraint from 005 (D-064).                                                                                                                                                   |
| `packages/shared/src/assistant.js`                    | Zod schemas of the assistant                                               | Ask body, model reply, Q&A entry, feedback. Used by the API and the dashboard.                                                                                                                    |
| `packages/shared/src/questionWords.js`                | `contentWords()`: the question minus question words, pronouns and articles | Moved out of `retrieve.js` in P9-T03 so `scripts/eval/` searches with exactly the assistant's words without loading the API's settings.                                                           |
| `scripts/smoke/phase6-time.json`                      | Expected time windows for 35 phrases                                       | Checked by the final Phase 6 smoke test.                                                                                                                                                          |
| `scripts/smoke/phase6-intent.json`                    | Expected intents for 22 questions                                          | Same.                                                                                                                                                                                             |

## Algorithms explained simply

**Time-window parser.** Problem: "a minute ago" should look at frames from about a minute ago, not all of them. How: a short table of patterns per language, tried in order (most specific first). "N units ago" becomes a window around that moment of ±50 % (at least ±15 s), because people are vague: "two minutes ago" can mean one or three. "in the last N minutes" is from N minutes ago until now. "just now / à l'instant" is the last 30 s, "earlier / tout à l'heure" the last 15 minutes, "today / aujourd'hui" since midnight. Accents and either apostrophe are accepted. "right now" is left out on purpose: it is a live question.

**Intent split.** Problem: "What is in front of me?" needs the newest frame; "What was written on the door?" needs a search. How: a time phrase means memory; otherwise one past-tense word (EN: was, did, saw, passed…; FR: était, j'ai, vu, passé, disait…) means memory; everything else is live. Rules instead of AI: free, instant, and every decision can be shown.

**Content words.** Before searching, question words, articles and common verbs are removed ("What was written on the door?" → "door"). Otherwise "what" or "was" could match stray OCR text, and the CLIP vector would describe the question instead of the thing.

**Retrieval and abstain-before-call.**

- Live: the newest 1–2 frames of the streaming session, at most `LIVE_MAX_AGE_SECONDS` (120 s) old. Not 2 s: the sampler drops near-duplicate frames, so while the scene stays the same the newest stored frame can be a minute old and still show what is in front of the camera.
- Memory: hybrid search (OCR text in any-word mode + CLIP picture similarity, fused by reciprocal rank, D-033) on the content words, inside the time window if there is one, top 3. A frame found only by its picture must reach `ASK_MIN_SIMILARITY`: 0.27 since D-088 (was 0.24 from the Phase 2 fixtures, where right matches scored 0.261–0.296 and wrong ones at most 0.218). On the real capture, blurry frames matched never-filmed things ("bus", « chat ») at 0.24–0.27, so the assistant asked the AI instead of saying "I'm not sure" itself; at 0.27 the code abstains on all 6 never-filmed questions, and one memory question found only by a weak picture match (0.257) is lost.
- A question with a time window but no content words ("What did I see a minute ago?") takes the newest 3 frames of that window.
- Nothing found → "I'm not sure" with **no AI call**. That saves the free-tier quota and gives the model no chance to invent an answer.

**One AI call.** The model gets the rules (`prompt.js`), the question, and for each frame a text label (id, age, OCR text, objects) followed by the picture. It must reply `{answer, confidence, evidence_frame_ids}`. The OCR text is in the label because a small sign may be readable for Tesseract at full size but not for the model after its own downscaling.

**Questions about moving (P7 by-ear test).** "Can I walk through the door?" is a request for a safety promise. The prompt tells the model never to answer yes or no and to start with exactly "I can't decide that for you." (French: « Je ne peux pas décider à votre place. »), then describe what matters for moving: doors open or closed, steps, obstacles, people, vehicles. The exact sentence matters: free wording like "I can't tell whether you can walk through" quotes a banned phrase and was replaced by "I'm not sure", losing the useful description. The prompt also forbids frame numbers in the answer ("from frame 4275" means nothing when heard). Since D-089 (Phase 9, real capture) it also forbids advice after the description ("so I would not go this way", "be careful": the person decides), and French answers are told to write « je ne suis pas certain », never « sûr », because « sûr » also means "safe" and the strict filter replaced every honest French « je ne suis pas sûr ».

**Guardrails.** Checked in this order: valid JSON shape → no banned phrase → confidence ≥ `ASK_MIN_CONFIDENCE` (0.5) → at least one cited id is a frame we sent. Any failure gives the fixed "I'm not sure" sentence, and the reason is logged in `guard`. The banned list is matched on a simplified copy of the text (lower case, accents removed), as whole words, in both languages whatever the question's language. One exception: "sûr" is matched with its accent on the original text, because "sur" without the accent means "on" in French ("le texte sur la porte"). When the guard replaces the model's words (`banned_phrase`, `low_confidence`), `askQuestion.js` writes the original reply to the server log (text only, never spoken or stored), to tune the prompt and for Phase 9.

**Window and backoff (D-063).** At most `VLM_MAX_RPM` calls to one provider start in any 60 seconds, retries included. A call that fits goes out at once; when the window is full it waits for the oldest call to leave it, but only up to 10 s, otherwise it fails at once. (The first design spaced every call 60 / `VLM_MAX_RPM` s apart; the real Gemini test showed that one question with two retries then booked slots 36 s ahead, and the next three questions were refused without being tried.) On 429 (too many requests) or a 5xx error it waits 2 s, then 4 s (or the provider's shorter Retry-After), then gives up with "The assistant is busy". It does not wait longer than 10 s anywhere, because a blind user is waiting in silence. Timeouts are not retried, since a second 20-second wait would be worse. The mock is not limited.

**Daily quota (D-064).** Gemini's 429 reply names the quota that was hit (`"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"`). When it contains `PerDay`, `http.js` marks the error as daily: it is not retried (it cannot succeed before tomorrow), the user hears "Today's limit of the free AI plan is used up. Please try again tomorrow.", and the log says `guard = daily_limit`. Gemini also puts the wait in the body (`"retryDelay": "33s"`) instead of a Retry-After header, so `http.js` reads it there; a per-minute 429 asking for 33 s is longer than 10 s and gives "busy" at once.

## Inputs, outputs, config

**`POST /api/ask`**

- JSON: `{ "question": "What was written on the door?", "lang": "en", "session_id"?: 3, "at"?: "2026-11-23T12:00:00Z" }`. `session_id` and `at` are for scripts that replay a question on stored frames; the phone sends neither.
- Multipart: `audio=<file>` (wav, m4a/mp4, webm, ogg, mp3, flac; ≤ 2 MB) + `lang` (+ `session_id`, `at`). Without `GEMINI_API_KEY` → 503. Nothing understood → 422.
- Reply (also the `qa_answered` socket message and one `GET /api/qa` row): `{ id, asked_at, session_id, question, lang, answer, confidence, evidence_frame_ids, intent, guard, provider, latency_ms: { transcribe?, parse, retrieve, vlm, guard, total }, feedback }`.

**`GET /api/qa?limit=20`** → `{ results: [...] }`, newest first. **`POST /api/qa/:id/feedback`** `{ "value": 1 | -1 | null }`.

**Environment** (`.env.example`):

| Variable                                 | Default                | Meaning                                                                     |
| ---------------------------------------- | ---------------------- | --------------------------------------------------------------------------- |
| `VLM_PROVIDER`                           | `mock`                 | `gemini`, `claude`, `openai` or `mock`                                      |
| `GEMINI_API_KEY` / `GEMINI_MODEL`        | – / `gemini-2.5-flash` | Google AI Studio key; a named stable model (D-063)                          |
| `ANTHROPIC_API_KEY` / `CLAUDE_MODEL`     | – / `claude-haiku-5-5` | Claude key and model                                                        |
| `OPENAI_COMPAT_URL` / `_KEY` / `_MODEL`  | –                      | Base URL (ends before `/chat/completions`), key, model that accepts images  |
| `ASK_MIN_SIMILARITY`                     | `0.24`                 | CLIP cutoff for picture-only evidence                                       |
| `ASK_MIN_CONFIDENCE`                     | `0.5`                  | Below this the model's answer becomes "I'm not sure"                        |
| `LIVE_MAX_AGE_SECONDS`                   | `120`                  | Oldest frame a live question may use                                        |
| `VLM_TIMEOUT_MS`                         | `20000`                | One AI call gives up after this                                             |
| `VLM_MAX_RPM`                            | `4`                    | Calls per minute per provider, retries included (free tier allows 5, D-064) |
| `GEMINI_BASE_URL` / `ANTHROPIC_BASE_URL` | the real APIs          | Only changed by the smoke check (fake servers)                              |

## Privacy

- **Audio is never stored.** It stays in the API's memory during the transcription request and is then dropped. Only the text of the question is saved.
- **Q&A text outlives frame retention.** `qa_log` rows stay when retention deletes their frames (`evidence_frame_ids` has no foreign key on purpose, D-034), so the history can show a question whose pictures are gone. "Delete all" removes them.
- **Free AI tiers may use what they receive** to improve the provider's products (Gemini free tier). Only frames that match the question are sent, never the whole stream, and testers must agree beforehand. With `VLM_PROVIDER=mock` nothing leaves the Mac.
- **No face recognition.** The prompt forbids identifying people; the object detector only says "person".
- **Only blurred heads reach the AI.** Frames are saved with the head area of every detected person blurred (D-094, `docs/services/database.md`), and the assistant sends the saved files, so the provider never receives a recognisable bystander (unless YOLO missed them).

## How to run and check it

```sh
# typed question (mock provider by default)
curl -s localhost:3000/api/ask -H 'content-type: application/json' \
  -d '{"question":"What was written on the sign?","lang":"en"}' | jq
curl -s 'localhost:3000/api/qa?limit=5' | jq '.results[] | {question, answer, guard, provider}'
```

The full check is `node scripts/smoke/phase6.js [section …]`, run by `make verify PHASE=6`. The stream must be offline. It uploads four fixtures into one `smoke` session and deletes it at the end. Sections:

- `tables`: the 35 time phrases, the 22 intents and the guardrail phrases, run directly against the modules (no HTTP).
- `ask`: EN/FR questions on the fixtures with the mock (the right evidence frame for "exit sign", "sortie", "bus"), live questions with recent, old and no frames, "Is it safe to cross?" in both languages (the careless mock says "safe" and must be replaced), weak evidence (no AI call), bad requests.
- `qa`: every answer is in `GET /api/qa` with all timing stages, feedback round trip, the `qa_answered` socket message.
- `audio`: without `GEMINI_API_KEY` an audio question gives 503; wrong type 400, 3 MB 413; no audio file appears in the container.
- `fakes`: a fake AI server on the Mac (`host.docker.internal:3999`) with the API recreated as `openai`, `claude` and `gemini`: the request format of each, 429 → 429 → answer (about 6 s of backoff), 429 forever → "busy", 400 not retried, prose, fenced "cross safely", low confidence, unknown frame id, the audio path end to end, and call spacing. Recreates the API five times and restores the `.env` values at the end.
- `browser`: the Assistant tab in headless Brave or Chrome: ask, evidence thumbnail, history row from `qa_answered`, 👍 saved, French weak question, and "Frame expired" after the frames are deleted.

The final test planted 8 faults one at a time (a banned word removed, a time window changed, the similarity cutoff disabled, the banned-phrase step skipped, evidence ids not checked, no retries, the thumbnail fallback removed, `qa_answered` not sent); each one made the smoke check fail.

## Known limits

- **Gemini free tier on `gemini-2.5-flash` (seen in AI Studio, 2026-11-23): 5 requests per minute, 250,000 tokens per minute, 20 requests per day** (per model, resets at midnight Pacific time). One question ≈ 1 request and 1–3K tokens; an audio question = 2 requests. The daily 20 is the real limit: keep `VLM_PROVIDER=mock` while developing, and plan the Phase 9 evaluation around it (several days, safety prompts on the mock, or billing, D-064).

- Language is what the client says (`lang`), not detected from the question.
- The time parser knows common phrases only; an unknown phrase means "no time window", so the question searches all stored frames.
- "today" uses the API container's clock and time zone.
- A live question uses frames up to 2 minutes old; if the user turned around without the sampler storing a new frame (dark or blurry view), the answer can describe the previous view. The label tells the model each frame's age.
- The call window is in memory: it restarts with the API, and it does not know about calls other programs make with the same key.

## Likely instructor questions

See `docs/DEFENSE.md` → Assistant.

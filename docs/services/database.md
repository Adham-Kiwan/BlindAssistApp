# Database & search (multimedia memory)

> Phase 2. Plain-language explanation of how frames are stored and found again. Decisions: D-006, D-021…D-024, D-026…D-028, D-030…D-034 in `docs/DECISIONS.md`.

## What it does (2–3 sentences)

PostgreSQL (with the pgvector extension) is the system's memory. Every frame the vision service decides to **keep** becomes one row in `frames`: when it was seen, its quality numbers, the text read on it, the objects detected, and a 512-number CLIP vector that describes what it looks like. The image itself and a small thumbnail are files on the `frames` Docker volume, and the row stores their paths. One database answers all three kinds of search: by **time**, by **text** (full-text index on the OCR text), and by **meaning** (vector index on the CLIP embedding). **Hybrid** search runs text and meaning together and merges them by rank.

## Where it sits (diagram)

```mermaid
flowchart LR
  S[Frame source<br/>upload / Phase 3 sampler] --> API[Express API<br/>ingest]
  API -- "image + last 20 hashes" --> V[Vision service<br/>POST /analyze]
  V -- "keep? + OCR, objects, embedding" --> API
  API -- "row" --> PG[(PostgreSQL + pgvector)]
  API -- "image + thumbnail files" --> FS[(frames volume<br/>/data/frames)]
  Q[Search / assistant] --> API
  API -- "SQL: time, full-text, vector" --> PG
```

## Schema (ER diagram)

```mermaid
erDiagram
  sessions ||--o{ frames : "contains"
  sessions ||--o{ qa_log : "contains"
  sessions ||--o{ alerts : "contains"
  frames   |o--o{ alerts : "evidence for"

  sessions {
    bigint id PK
    text label
    text source "upload | webrtc | smoke"
    timestamptz started_at
    timestamptz ended_at "NULL while running"
  }
  frames {
    bigint id PK
    bigint session_id FK
    timestamptz captured_at "search + retention"
    timestamptz ingested_at "when the API stored it"
    char64 content_sha256 UK "idempotent ingest"
    text image_path
    text thumb_path
    integer width
    integer height
    integer bytes
    char16 phash "dedupe"
    smallint nearest_distance "NULL = no history"
    real sharpness
    real brightness
    real contrast
    boolean enhanced
    text ocr_text
    real ocr_conf
    jsonb objects "YOLO labels"
    vector512 embedding "CLIP, HNSW index"
    tsvector tsv "generated from ocr_text"
  }
  qa_log {
    bigint id PK
    bigint session_id FK
    timestamptz asked_at
    text language "en | fr"
    text question "text only, no audio"
    text answer
    real confidence
    bigint_array evidence_frame_ids "no FK on purpose"
    text provider "gemini | claude | openai | mock"
    jsonb latency_ms
    smallint feedback "-1 | 1"
  }
  alerts {
    bigint id PK
    bigint session_id FK
    bigint frame_id FK "SET NULL if frame expires"
    timestamptz created_at
    text kind
    text message "hedged, never safe"
    real confidence
  }
```

The diagram shows the key columns. Every `frames` column is in the mapping table below and in `apps/api/migrations/002_frames.sql`. `qa_log` is filled by the assistant since Phase 6 (every answer, see `docs/services/assistant.md`; migration 005 adds `intent` and `guard`) and `alerts` in Phase 8; their tables already exist so the schema is complete from the start.

How `/analyze` fields map to `frames` columns (full list in `apps/api/migrations/002_frames.sql`):

| `/analyze` field                                          | Column(s)                                                                                 |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `phash`, `nearest_distance`                               | `phash` (16 hex chars), `nearest_distance`                                                |
| `quality.*`                                               | `sharpness`, `brightness`, `contrast`, `clipped_dark`, `clipped_bright`, `quality_labels` |
| `enhancement` (null = nothing to fix)                     | `enhanced` (true/false), `enhancement_applied`                                            |
| `ocr.ran`, `ocr.text`, `ocr.mean_confidence`, `ocr.words` | `ocr_ran`, `ocr_text`, `ocr_conf`, `ocr_words`                                            |
| `objects`                                                 | `objects` (jsonb)                                                                         |
| `embedding` (512 floats)                                  | `embedding vector(512)`                                                                   |
| `timings_ms`                                              | `vision_timings_ms`                                                                       |
| (computed by the API)                                     | `content_sha256`, `captured_at`, `image_path`, `thumb_path`, `width`, `height`, `bytes`   |
| (computed by Postgres)                                    | `tsv` = `to_tsvector('simple_unaccent', ocr_text)` (D-087)                                |

Indexes, and the question each one answers fast:

| Index                   | Kind            | Answers                                                            |
| ----------------------- | --------------- | ------------------------------------------------------------------ |
| `frames_session_time`   | B-tree          | "frames of this session between 10:01 and 10:03", "last 20 hashes" |
| `frames_captured_at`    | B-tree          | retention: "frames older than 60 minutes"                          |
| `frames_tsv`            | GIN             | "frames whose text contains _sortie_"                              |
| `frames_embedding_hnsw` | HNSW (cosine)   | "frames that look most like _une fleur_"                           |
| `frames_objects`        | GIN (jsonb)     | "frames with a bus"                                                |
| `content_sha256` UNIQUE | B-tree (unique) | "did we already store these exact bytes?"                          |

## Main flow (sequence diagram)

Ingest of one frame (`apps/api/src/ingest/ingestFrame.js`), called by `POST /api/frames` and by the live stream sampler (`apps/api/src/stream/sampler.js`, P3-T03):

```mermaid
sequenceDiagram
  participant C as Client / sampler
  participant API as Express API
  participant PG as PostgreSQL
  participant V as Vision service
  participant FS as frames volume
  C->>API: POST /api/frames (image, session_id, captured_at)
  API->>API: multer (≤10 MB, JPEG/PNG) + Zod fields, session exists?
  API->>API: sha256(image bytes)
  API->>PG: SELECT id WHERE content_sha256 = ?
  alt same bytes already stored
    PG-->>API: id
    API-->>C: 200 {status: already_stored, frame_id}  (vision not called)
  else new bytes
    API->>PG: last 20 phash of this session (newest first)
    API->>V: POST /analyze (image, recent_hashes)
    V-->>API: AnalyzeResponse (Zod-validated)
    alt keep = false
      API-->>C: 200 {status: dropped, drop_reason}  (nothing stored)
    else keep = true
      API->>API: blur the head area of each "person" box (D-094)
      API->>FS: write image + thumbnail (tmp + rename)
      API->>PG: INSERT ... ON CONFLICT (content_sha256) DO NOTHING
      API-->>C: 201 {status: stored, frame_id, timings_ms}
    end
  end
```

## File-by-file walkthrough

| File                                               | Job                                                         | Key idea                                                                                                                                                |
| -------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/migrations/001_sessions.sql`             | `sessions` table                                            | Everything belongs to a session; deleting it cascades.                                                                                                  |
| `apps/api/migrations/002_frames.sql`               | `frames` table + its 5 indexes                              | One row per kept frame; `tsv` is generated, `embedding` is `vector(512)`.                                                                               |
| `apps/api/migrations/003_qa_log.sql`               | `qa_log` table (used in Phase 6)                            | Stores the question _text_, never audio.                                                                                                                |
| `apps/api/migrations/005_qa_log_assistant.sql`     | Adds `intent` and `guard` to `qa_log` (P6-T10)              | Why each answer is what it is; see `docs/services/assistant.md`.                                                                                        |
| `apps/api/migrations/006_qa_log_daily_limit.sql`   | Allows `guard = 'daily_limit'` (D-064)                      | The AI's daily quota was used up; see `docs/services/assistant.md`.                                                                                     |
| `apps/api/migrations/007_unaccent_search.sql`      | Accent-insensitive text search (D-087)                      | `simple_unaccent` = `simple` + the `unaccent` dictionary; the `tsv` column and its GIN index are rebuilt with it, so « réunion » finds OCR's "REUNION". |
| `apps/api/migrations/004_alerts.sql`               | `alerts` table (used in Phase 8)                            | `frame_id` becomes NULL when retention deletes the frame.                                                                                               |
| `apps/api/src/config.js`                           | Reads and checks env variables with Zod                     | Bad config stops the API at startup with a clear message.                                                                                               |
| `apps/api/src/db/pool.js`                          | The one `pg` connection pool                                | Reuses a few connections instead of reconnecting per query.                                                                                             |
| `apps/api/src/db/migrate.js`                       | Migration runner                                            | Runs each `.sql` file once, in order, in a transaction, under a lock.                                                                                   |
| `apps/api/src/index.js`                            | Starts the API                                              | Runs migrations **before** listening, so requests always see the schema.                                                                                |
| `apps/api/src/storage/thumbnail.js`                | Image size/format + 320 px JPEG thumbnail (`sharp`)         | Reads only the header for the size; thumbnails keep the aspect ratio.                                                                                   |
| `apps/api/src/storage/frameFiles.js`               | Write / read / delete frame files                           | Paths come only from the session id + sha256; tmp file + rename = atomic.                                                                               |
| `apps/api/src/storage/blurHeads.js`                | Blurs the head area of every detected person (D-094)        | A square at the top of each YOLO "person" box, as tall as the box is wide; no person → the same bytes are saved.                                        |
| `apps/api/scripts/check-storage.js`                | Storage smoke check (runs in the api container)             | Write → read back → thumbnail size → path escape refused → delete.                                                                                      |
| `packages/shared/src/vision.js`                    | Zod copy of the vision `/analyze` and `/embed-text` replies | A shape change on the Python side fails loudly at the API boundary.                                                                                     |
| `packages/shared/src/frames.js`                    | Zod: upload fields, ingest result, public frame             | Ingest result = one of `stored` / `already_stored` / `dropped`.                                                                                         |
| `packages/shared/src/sessions.js`                  | Zod: create-session body, session reply                     | `source` is `upload`, `webrtc` or `smoke`.                                                                                                              |
| `apps/api/src/db/sessionsRepo.js`                  | SQL for `sessions`                                          | Deleting a session cascades to frames, questions, alerts.                                                                                               |
| `apps/api/src/db/framesRepo.js`                    | SQL for `frames` (find by sha, recent hashes, insert, get)  | The vector is sent as text `'[...]'` and cast with `::vector`.                                                                                          |
| `apps/api/src/vision/visionClient.js`              | Calls `POST /analyze` and `POST /embed-text` with `fetch`   | 30 s / 10 s timeouts; vision down → 502; bad input → 400.                                                                                               |
| `apps/api/src/ingest/ingestFrame.js`               | The ingest decision (diagram above)                         | sha first (skip vision), files before row, undo files if the insert fails.                                                                              |
| `apps/api/src/http/errors.js`                      | Turns errors into JSON replies                              | Zod → 400, too big → 413, `HttpError` → its status, else 500.                                                                                           |
| `apps/api/src/routes/sessions.js`                  | `/api/sessions` endpoints                                   | Delete = rows first, then the folder.                                                                                                                   |
| `apps/api/src/routes/frames.js`                    | `/api/frames` endpoints (upload, read, image, thumb)        | The public frame never includes file paths or the embedding.                                                                                            |
| `packages/shared/src/search.js`                    | Zod: search queries + the common `{results}` reply          | `from > to` is refused by a `refine`; query text is coerced to numbers.                                                                                 |
| `apps/api/src/db/searchRepo.js`                    | SQL for searches (time range, OCR text, vector)             | Missing bound = NULL, and `$1 IS NULL OR …` turns that condition off.                                                                                   |
| `apps/api/src/search/fuseRanks.js`                 | Reciprocal-rank fusion for hybrid search (no SQL)           | Score = Σ 1/(60+rank); recency only re-orders frames already found.                                                                                     |
| `apps/api/src/http/frameJson.js`                   | Row → public frame JSON                                     | One mapping for `GET /api/frames/:id` and every search hit.                                                                                             |
| `apps/api/src/routes/search.js`                    | `/api/search/*` endpoints (D-030)                           | Zod query → session exists? → repo → Zod reply.                                                                                                         |
| `packages/shared/src/retention.js`                 | Zod: retention status/run reply, delete-all reply           | `last_run` is `null` until the first run finishes.                                                                                                      |
| `apps/api/src/retention/retention.js`              | The retention job: run once, run on a timer                 | Rows first, then files; a second call while running waits for the first.                                                                                |
| `apps/api/src/routes/retention.js`                 | `GET /api/retention`, `POST /api/retention/run`             | Status for the dashboard; "run now" for the smoke check.                                                                                                |
| `apps/api/src/routes/data.js`                      | `DELETE /api/data` ("delete all now")                       | One transaction for the rows, then empty the frames folder.                                                                                             |
| `scripts/smoke/phase2.js` + `phase2-expected.json` | Host smoke check through the real API                       | Expected keep/drop per fixture, written down before running.                                                                                            |

## Search at a glance

Four ways to find a frame again. Each one uses its own index on the same `frames` table.

| Search   | Example question                          | Endpoint               | Index used                                          | Order                                          | Can return nothing?                         |
| -------- | ----------------------------------------- | ---------------------- | --------------------------------------------------- | ---------------------------------------------- | ------------------------------------------- |
| Time     | "What did I see between 10:01 and 10:03?" | `/api/search/time`     | B-tree `frames_session_time` / `frames_captured_at` | newest first                                   | yes, if the window is empty                 |
| Text     | "Where did I see the word _sortie_?"      | `/api/search/text`     | GIN `frames_tsv` (inverted word index)              | `ts_rank`, then newest                         | yes, if no frame has all the words          |
| Semantic | "When did I see a flower / une fleur?"    | `/api/search/semantic` | HNSW `frames_embedding_hnsw` (cosine)               | most similar first                             | yes, below the 0.24 similarity cutoff       |
| Hybrid   | "Il y avait un panneau sortie ?"          | `/api/search/hybrid`   | GIN + HNSW (both lists), then fusion in JavaScript  | RRF score `Σ 1/(60+rank)`, recency breaks ties | yes, if neither list finds anything (D-033) |

**Which one the assistant uses (Phase 6), and why:** hybrid. A spoken question can be about words on a sign (text finds them even when CLIP does not) or about a scene with no text (CLIP finds it). Hybrid runs both and merges them by rank. It keeps the right to say "I'm not sure": the picture list keeps its cutoff and recency never adds a frame, so a question about something never seen still returns `[]`. Time search narrows the window when the question says "two minutes ago".

## Algorithms explained simply

### Migration runner (D-027)

- **Problem:** the database schema must be created on a fresh machine and updated on an old one, without anyone typing SQL.
- **How:** the schema is a list of numbered files. A table `schema_migrations` lists the files that already ran. At startup the API takes a lock (`pg_advisory_lock`, so two API processes cannot migrate at the same time), lists the files in name order, and runs only the ones not yet listed, each inside `BEGIN … COMMIT`. If a file fails, `ROLLBACK` undoes it and the API refuses to start.
- **Why forward-only:** to change the schema we add a new file (`005_...sql`); old files are never edited, so every database ends up in the same state.

### Generated tsvector (full-text, D-021)

- A `tsvector` is the text turned into a sorted list of words (`"EXIT  Open"` → `'exit' 'open'`). `GENERATED ALWAYS AS (...) STORED` means Postgres recomputes it whenever `ocr_text` changes, so the API can never forget to update it.
- The `simple` config only lower-cases and splits words. We do not use the English or French dictionaries because the OCR text mixes both languages and a stemmer for one language damages words of the other. Since D-087 accents are removed too, with a text-search configuration (`simple_unaccent` = `simple` + the `unaccent` dictionary) rather than the `unaccent()` function: a generated column only accepts IMMUTABLE expressions, and `to_tsvector(config, text)` with a fixed configuration is one.

### Vector index (semantic, HNSW + cosine)

- Each frame has a 512-number CLIP vector; a question is turned into a vector in the same space. "Most similar" = smallest **cosine distance** (`<=>` in pgvector), i.e. the smallest angle between the two arrows. CLIP vectors are compared by direction, not length, so cosine is the right measure.
- Checking every row works for hundreds of frames but not for many thousands. **HNSW** builds a layered "small-world" graph in which each vector is linked to its near neighbours, so the search hops from neighbour to neighbour towards the query instead of scanning everything. It is approximate (it may very rarely miss the true best match) but fast, and needs no training step (unlike IVFFlat).

### Frame files on disk (P2-T02, D-022)

- **Layout:** `/data/frames/<session id>/<sha256>.jpg` and `<sha256>.thumb.jpg`. The database stores the part after `/data/frames/`. One folder per session means deleting a session (or retention) is one folder removal.
- **Why the sha256 as file name:** the same bytes always get the same name, so a repeated upload can never create a second copy, and the name contains only `0-9a-f` (no user text in paths). `frameFiles.js` also checks every resolved path stays inside `FRAMES_DIR`, so `../../etc/passwd` is refused.
- **Atomic write:** the file is written to `name.tmp-xxxx` and then renamed. Inside one folder a rename is atomic: anyone reading sees no file or the full file, never half an image, even if the API crashes mid-write.
- **Thumbnail:** `sharp` (libvips) shrinks to 320 px wide, JPEG quality 70 (~10 KB instead of ~50 KB). It is made once at ingest, not on every dashboard request.

### Blurring people's heads before saving (D-094)

- **Problem:** the camera films bystanders. Their faces should not be kept on disk, shown on the dashboard or sent to the AI provider in a recognisable form.
- **How:** vision already returns a box for every object, as fractions of the image, and some boxes are labelled `person`. Before `writeFrame()`, `blurHeads.js` takes, for each person box, a **square at the top of the box, as tall as the box is wide** (never taller than the box), cuts it out, applies a Gaussian blur (sigma = side ÷ 6, at least 3) and pastes it back. The image is first turned upright from its EXIF orientation, because OpenCV does the same when it reads the image for YOLO, so the boxes line up with the pixels.
- **Why a square as wide as the box:** a standing person's box is about 2.5× taller than wide, so the square covers the head and shoulders. For a close-up the box is nearly square and all of it is blurred. A fixed "top quarter" would cover only the forehead of a close-up face.
- **What does not change:** OCR, YOLO, CLIP, the hazard scores and the pHash all run on the original image in memory before this step. The sha256 is still the hash of the **uploaded** bytes, so a re-sent upload is still `already_stored`. A frame without a person is saved byte for byte as before.
- **What changes:** the saved image and its thumbnail are the blurred version (JPEG quality 90, or PNG for PNG uploads), so the dashboard and the AI answer only ever see blurred heads.
- **No face model:** nothing looks for faces or tells people apart. The area is guessed from the box YOLO already gives.
- **Checked by** `scripts/smoke/phase2.js ingest`: on `bus.jpg` (3 people found) the head squares change by a mean of 37.7 grey levels (threshold ≥ 15) and the rest of the picture by 0.5 (threshold ≤ 2, JPEG re-encoding only); the other fixtures, without people, are saved unchanged. Planted faults "no blur" and "whole picture blurred" each fail the check.

### Idempotent ingest and per-session dedupe (P2-T03, D-026)

- **Idempotent** = sending the same frame twice has the same effect as sending it once. The API computes the sha256 of the uploaded bytes (a fingerprint that changes completely if one byte changes). If a row with that fingerprint exists, it answers `already_stored` with the old id and does not even call the vision service. The `UNIQUE` constraint on `content_sha256` is the safety net if two identical uploads arrive at the same moment: the second `INSERT` does nothing (`ON CONFLICT DO NOTHING`) and the API returns the existing id.
- **sha256 vs pHash:** sha256 answers "exactly the same file?" (re-sent upload). The perceptual hash answers "the same _scene_?" (the camera did not move; sensor noise and JPEG differences are ignored). Both are needed.
- **Dedupe history:** the vision service is stateless (D-020), so the API sends it the pHash of the session's last 20 kept frames, newest first. Only the _same session_ counts: frames from yesterday's walk never make today's frames look like duplicates. The smoke check proves it: `dark.jpg` is a duplicate in session A (the EN sign was kept just before; the hash ignores brightness), but it is stored, with enhancement, as the first frame of session B.
- **Only kept frames are stored:** a dropped frame (duplicate or unrecoverable) leaves nothing on disk or in the database; the reply still tells the caller why it was dropped.
- **Crash safety:** files are written before the row, so a row never points at a missing file. If the `INSERT` fails, the files are deleted again. `make verify` checks that the number of files is exactly 2 × the number of rows.
- **Known limit:** two uploads to the same session at the same moment cannot see each other's hash, so both could be kept. The Phase 3 sampler sends one frame at a time, so this does not happen in practice.

### Search by time range (P2-T04, D-030)

`GET /api/search/time?from=…&to=…&session_id=…&limit=…` answers "what did the camera see between 10:01 and 10:03?". It feeds the dashboard timeline, the Phase 6 time parser ("two minutes ago") and the recency list of hybrid search.

```mermaid
sequenceDiagram
  participant C as Client
  participant R as routes/search.js
  participant Z as Zod (timeSearchQuerySchema)
  participant DB as searchRepo.js → PostgreSQL
  C->>R: GET /api/search/time?from&to&session_id&limit
  R->>Z: parse query (dates ISO-8601, from ≤ to, 1 ≤ limit ≤ 100)
  Z-->>R: ok, or ZodError → 400
  R->>DB: session exists? (only if session_id given) → else 404
  R->>DB: framesInTimeRange(from, to, sessionId, limit)
  DB-->>R: rows, newest first
  R-->>C: 200 {results: Frame[]} (each row → toApiFrame, checked by searchResultSchema)
```

The SQL, line by line:

```sql
SELECT <FRAME_COLUMNS> FROM frames                      -- same columns as GET /api/frames/:id, no embedding
WHERE ($1::timestamptz IS NULL OR captured_at >= $1)    -- no "from" → this line is always true
  AND ($2::timestamptz IS NULL OR captured_at <= $2)    -- no "to"   → always true
  AND ($3::bigint IS NULL OR session_id = $3)           -- no session → every session
ORDER BY captured_at DESC, id DESC                      -- newest first; id breaks ties
LIMIT $4
```

- **Optional bounds with one query:** a missing value is sent as `NULL`, and `NULL IS NULL` is true, so the condition disappears. One query covers "between", "since", "until" and "latest N", without building SQL strings by hand.
- **Inclusive bounds:** a frame captured exactly at `to` is in the window; the smoke check asks for 30 s..60 s and expects both the frame at 30 s and the one at 60 s.
- **Tie-breaker:** two frames can share a timestamp; ordering by `id` too makes the answer the same every time (tests and the dashboard need a stable order).
- **Indexes:** `frames_session_time (session_id, captured_at DESC)` serves one session, `frames_captured_at` serves all sessions. Check with `EXPLAIN` in psql; on a table with a handful of rows Postgres rightly prefers a plain scan, the index pays off once thousands of frames exist.
- **Checked by:** `node scripts/smoke/phase2.js time` seeds 6 frames at known offsets in two sessions and compares six windows (cut on both sides, inclusive bounds, all sessions vs one, latest N, empty) plus the 400/404 boundary cases.

### Search by OCR text (P2-T05, D-031)

`GET /api/search/text?q=…&session_id=…&from=…&to=…&limit=…` answers "where did I see the word _sortie_?". It reads the text the vision service found on each frame (Tesseract, P1-T04). It feeds the dashboard search box and the full-text list of hybrid search (P2-T07).

```mermaid
sequenceDiagram
  participant C as Client
  participant R as routes/search.js
  participant Z as Zod (textSearchQuerySchema)
  participant DB as searchRepo.js → PostgreSQL
  C->>R: GET /api/search/text?q&session_id&limit
  R->>Z: parse query (q trimmed, 1–200 chars, 1 ≤ limit ≤ 100)
  Z-->>R: ok, or ZodError → 400
  R->>DB: session exists? (only if session_id given) → else 404
  R->>DB: framesMatchingText(q, sessionId, limit)
  DB-->>R: rows, best match first
  R-->>C: 200 {results: Frame[]} (each row → toApiFrame, checked by searchResultSchema)
```

The SQL, line by line:

```sql
SELECT <FRAME_COLUMNS>
FROM frames, websearch_to_tsquery('simple_unaccent', $1) AS query   -- turn the user's text into a search query, once
WHERE tsv @@ query                                         -- "does this frame's word list match?" (GIN index)
  AND ($2::bigint IS NULL OR session_id = $2)              -- no session → every session
ORDER BY ts_rank(tsv, query) DESC, captured_at DESC, id DESC  -- best match, then newest, then id
LIMIT $3
```

- **Two sides, same rules:** when a frame is stored, Postgres fills `tsv = to_tsvector('simple_unaccent', ocr_text)` by itself: `"EXIT OPEN"` becomes `'exit':1 'open':2` (lower-cased words with their positions). The query goes through the same config, so `EXIT`, `Exit` and `exit` all find it (D-021). Since D-087 the config also removes accents on both sides (`simple_unaccent`): Tesseract often drops the accent of capital letters (« RÉUNION » → "REUNION"), and the real capture showed the French question « À quelle heure était la réunion ? » never matching.
- **`websearch_to_tsquery`** reads text the way a search engine does: `exit sortie` → `'exit' & 'sortie'` (both words), `exit or sortie` → either, `exit -open` → `'exit' & !'open'`, `"sortie de secours"` → the words next to each other. Unlike `to_tsquery` it never fails on odd input, so any text a user types is safe. Text with no word at all (`!!!`) becomes an empty query that matches nothing (Postgres logs a harmless NOTICE) → `{results: []}`.
- **`@@` + GIN index:** `frames_tsv` is an inverted index — for each word, the list of rows containing it — like the index at the back of a book. Postgres looks the words up instead of reading every frame's text.
- **`ts_rank`** gives a score: higher when more of the query's words appear, and more often. On equal scores (common for short signs: `exit or sortie` scores 0.0304 on both sign frames) the newest frame wins, then the id, so the order is always the same.
- **Limits:** accents still matter (`sécurité` does not find `SECURITE`; `unaccent` is postponed, D-021), and words that OCR misread cannot be found by text — semantic search (P2-T06) covers that.
- **Checked by:** `node scripts/smoke/phase2.js text` seeds the EN sign, the FR sign and the flower in one session and the bus in another, then checks 10 queries (EN word, upper case, FR word, AND, AND across frames, `or` with the tie-break order, `-word`, a word that is not there, session filter both ways) plus the 400/404 cases and `q=!!!` → 200 with no results.

### Semantic search (P2-T06, D-032)

`GET /api/search/semantic?q=…&session_id=…&from=…&to=…&limit=…&min_similarity=…` answers "when did I see a flower?" — in English **or French** — even when the frame has no text on it. It feeds the dashboard search box and the vector list of hybrid search (P2-T07).

```mermaid
sequenceDiagram
  participant C as Client
  participant R as routes/search.js
  participant V as vision /embed-text (CLIP text model)
  participant DB as searchRepo.js → PostgreSQL (HNSW)
  C->>R: GET /api/search/semantic?q=une fleur
  R->>R: Zod: q 1–200 chars, 1 ≤ limit ≤ 100, -1 ≤ min_similarity ≤ 1 (else 400)
  R->>DB: session exists? (only if session_id given) → else 404
  R->>V: POST {text: "une fleur"}
  V-->>R: {embedding: 512 numbers, length 1}
  R->>DB: framesSimilarTo(vector, sessionId, cutoff, limit)
  DB-->>R: rows + similarity, most similar first
  R-->>C: 200 {results: [Frame + similarity]}
```

The SQL, line by line:

```sql
SELECT <FRAME_COLUMNS>, 1 - (embedding <=> $1::vector) AS similarity  -- cosine similarity, 1 = same direction
FROM frames
WHERE ($2::bigint IS NULL OR session_id = $2)                         -- no session → every session
  AND 1 - (embedding <=> $1::vector) >= $3                            -- weak matches are not evidence
ORDER BY embedding <=> $1::vector, captured_at DESC, id DESC          -- closest picture first (HNSW index)
LIMIT $4
```

- **One space for pictures and words:** when a frame is stored, CLIP turns the picture into 512 numbers. At search time the multilingual CLIP _text_ model turns `une fleur` into 512 numbers in the same space, close to the English `a flower` (P1-T06). So one image vector serves both languages.
- **Cosine:** `<=>` is pgvector's cosine distance; `1 - distance` is the cosine similarity. Both vectors have length 1, so it is just the dot product. The API returns it as `similarity`, so the dashboard and the assistant (P6) can show and threshold it.
- **The cutoff (`SEMANTIC_MIN_SIMILARITY`, default 0.24):** vector search always has a "nearest" frame, even for a question about something never seen. Without a cutoff, "an elephant" would return the flower. Below the cutoff → no result → the assistant says "I'm not sure". `min_similarity=-1` switches it off (used by the smoke check).
- **How 0.24 was chosen** (fixtures, all EN/FR queries against flower, temple, both signs, bus):

  | Query                                                                               | Right frame (score)  | Best wrong frame (score) |
  | ----------------------------------------------------------------------------------- | -------------------- | ------------------------ |
  | a flower / une fleur                                                                | flower 0.296 / 0.288 | bus 0.193 / 0.203        |
  | a temple / un temple                                                                | temple 0.264 / 0.261 | flower 0.216 / 0.218     |
  | a bus / un bus                                                                      | bus 0.277 / 0.274    | FR sign 0.199 / 0.201    |
  | an exit sign                                                                        | EN sign 0.288        | FR sign 0.216            |
  | an elephant, un piano, a swimming pool, a cat, une voiture rouge… (nothing like it) | —                    | at most 0.216            |

  Right matches score 0.261–0.296, wrong ones at most 0.218: 0.24 sits in the middle of that gap. CLIP scores are small numbers (0.3 is a strong match), so the gap is narrow; Phase 9 recalibrates on real phone footage.

- **Known weakness:** `un panneau sortie` scores ~0.21 against everything (the French text model does not place that phrase near the sign picture), so it returns nothing. OCR text search finds `sortie` directly; hybrid search (below) combines both lists.
- **HNSW limit:** the index examines `hnsw.ef_search` (default 40) candidates, so at most ~40 frames come back per query, and the cutoff can only remove from those. Enough for "show me the best few"; raise `ef_search` if a page of 100 is ever needed.
- **Checked by:** `node scripts/smoke/phase2.js semantic` seeds flower, temple and EN sign in one session and the bus in another, then checks 11 queries (EN + FR for flower/temple/bus, an exit sign, two "nothing like it" queries, session filter both ways), that `min_similarity=-1` returns all 4 frames sorted with the flower first, and the 400/404 cases.

### Hybrid search (P2-T07, D-023, D-033)

`GET /api/search/hybrid?q=…&session_id=…&from=…&to=…&limit=…&min_similarity=…` is the search the assistant (Phase 6) will use: one question, both kinds of evidence. It runs the **OCR text** list and the **picture** list at the same time, then merges them with **reciprocal-rank fusion (RRF)**.

```mermaid
flowchart LR
  Q["q = un panneau sortie"] --> W["words ≥ 3 chars:<br/>panneau, sortie"]
  W --> T["framesMatchingText(mode any)<br/>'panneau' | 'sortie' → ranked by ts_rank"]
  Q --> E["vision /embed-text"] --> P["framesSimilarTo<br/>cosine ≥ 0.24 → ranked by similarity"]
  T --> F["fuseRanks<br/>+ recency over the frames found<br/>score = Σ 1/(60+rank)"]
  P --> F
  F --> R["results: Frame + score,<br/>similarity|null, matched_by"]
```

- **Why ranks, not scores:** `ts_rank` (e.g. 0.06) and cosine similarity (e.g. 0.29) are on different scales, so adding them means nothing. RRF only looks at each frame's position in each list: `score = Σ 1/(60 + rank)`, rank 1 = best. k = 60 is the standard value: rank 1 (1/61) is only slightly ahead of rank 2 (1/62), so being found by **two** lists beats being first in one.
- **Worked example** (`exit or sortie`, fixtures): both signs are in the text list and in the picture list.

  | Frame   | text rank | picture rank | recency rank | score                       |
  | ------- | --------- | ------------ | ------------ | --------------------------- |
  | FR sign | 1         | 2            | 1 (newer)    | 1/61 + 1/62 + 1/61 = 0.0489 |
  | EN sign | 2         | 1            | 2            | 1/62 + 1/61 + 1/62 = 0.0487 |

  The two lists disagree, so the newer frame wins: recency breaks the tie.

- **Recency only among frames already found (D-033):** D-023 listed recency as a third list. If that list held every recent frame, hybrid would return something for **any** question, and the assistant could never say "I'm not sure". So recency only ranks frames that text or picture search already found: it can move a newer match up, never add a new frame. Nothing found → `[]`.
- **Any word, not all words:** `/text` ANDs the words (precise for a person typing). Hybrid ORs them, because spoken questions contain extra words (`un panneau sortie`: only `SORTIE` is on the sign). `ts_rank` still puts frames that match more words first.
- **Short words are ignored in any-word mode:** OCR misreads leave stray letters on frames (the bus fixture reads `cero. =. SRR a.`). Without this rule, `a door` matched the bus through `a`. Words under 3 characters are dropped unless they contain a digit (`15` for a bus number). The words are split on anything that is not a letter or digit, so `-` or quotes cannot become search operators.
- **Each list's size:** up to 50 rows per list (`HYBRID_POOL`, more if `limit` is bigger). Rank 50+ adds less than 1/110 to a score, and the HNSW index returns about 40 rows anyway.
- **Reply fields:** `score` (at most 3/61 ≈ 0.049: rank 1 in all three lists), `similarity` (CLIP score, `null` if the picture list did not find the frame), `matched_by` (`text`, `semantic` or both). Phase 6 uses these to decide whether the evidence is strong enough.
- **Time window:** optional `from`/`to` (inclusive) apply to both lists, so "il y a deux minutes" (Phase 6 parser) narrows the search.
- **Checked by:** `node scripts/smoke/phase2.js hybrid` seeds both signs, flower and temple in one session and the bus in another, then checks 10 queries: `un panneau sortie` (text alone saves the semantic miss), `exit`, `an exit sign` (both lists), `une fleur` (picture only), `an elephant` and `a door` (nothing, so abstention survives), `exit or sortie` (both signs), a time window, and the session filter both ways. It also checks fused order, `similarity`/`matched_by` consistency with the cutoff off, and the 400/404 cases.

### Retention and "delete all now" (P2-T08, D-024, D-034)

"Keep only what is needed": a frame is deleted once it is older than `RETENTION_MINUTES` (default 60). Old means **captured** long ago (`captured_at`), not uploaded long ago — that is what the user means by "an hour ago".

```mermaid
sequenceDiagram
  participant T as Timer (in the API)
  participant R as retention.js
  participant DB as Postgres
  participant FS as /data/frames
  Note over T: at startup, then every RETENTION_INTERVAL_SECONDS
  T->>R: runRetention()
  R->>DB: DELETE FROM frames WHERE captured_at < now() − 60 min RETURNING image_path, thumb_path
  DB-->>R: cutoff + paths of the deleted rows
  R->>FS: rm each image + thumbnail
  R-->>T: { at, cutoff, deleted }
```

- **One SQL statement:** a CTE computes the cutoff with Postgres' own clock (`now() - make_interval(mins => $1)`), the `DELETE … RETURNING` hands back the file paths, and `json_agg` packs them into one row. The `frames_captured_at` index turns the `WHERE` into a range scan.
- **Rows first, files second** (same as session delete): if the API crashes in between, only orphan files are left, never a row pointing at a missing image. `make verify` counts files vs. rows and would catch orphans.
- **What is kept:** sessions, `qa_log` (its `evidence_frame_ids` has no foreign key on purpose) and `alerts` (`frame_id` becomes NULL). Empty session folders are left; they hold no data.
- **When it runs:** once at startup (catches up after the API was down) and then every `RETENTION_INTERVAL_SECONDS` (60), so a frame lives at most 60 min + 60 s. A run that is already going is reused instead of started twice (timer and "run now" at the same moment).
- **Delete all now (`DELETE /api/data`):** one transaction deletes every session (cascade: frames, questions, alerts) and the questions/alerts with no session, then every file and folder inside `/data/frames` (the folder itself is the volume's mount point and stays). User decision: "delete all" really means all. The smoke check calls it, so `make verify PHASE=2` empties the dev database.
- **Checked by:** `node scripts/smoke/phase2.js retention` checks the timer ran within the last interval, uploads 2 frames captured 90 min ago and 2 captured 1 min ago, runs retention, then expects the old frames' row/image/thumb → 404 and the new ones → 200; then delete-all → no sessions left, a second delete-all → 0/0. The verify orphan-file check confirms the files really left the disk.

## Known limits

Collected from the sections above, with what deals with each one:

- **Thresholds come from synthetic fixtures.** The 0.24 similarity cutoff and the vision thresholds were set on a handful of generated images. Phase 9 recalibrates them on real phone footage.
- **Accents matter in text search.** `securite` does not find `SÉCURITÉ`: `unaccent` cannot be used in a generated column (D-021). Semantic and hybrid search cover some of this.
- **Words OCR misread cannot be found by text.** Semantic search covers the scene, not the exact word.
- **Semantic search misses some French phrases** (`un panneau sortie` scores ~0.21). Hybrid search falls back on the OCR word `sortie`.
- **HNSW returns about 40 candidates per query** (`hnsw.ef_search` = 40). Enough for "the best few"; raise `ef_search` if a page of 100 is ever needed.
- **Two uploads to the same session at the same moment** cannot see each other's hash, so both could be kept. The Phase 3 sampler sends one frame at a time.
- **No paging.** `limit` is at most 100. A long timeline would page by time ("frames before X", keyset), not with `OFFSET`.
- **A person YOLO misses is not blurred** (D-094): below 0.35 confidence, a person seen only from behind at the edge, or very small. The head area is a guess from the box, so a person bending or lying down may be blurred in the wrong place. Retention (60 min) still bounds how long any picture is kept.
- **One Postgres, one disk.** Fine for one user and an hour of frames (~3,600 rows at 1 fps at most, far fewer after dedupe). Many users would need more storage and possibly IVFFlat or partitioning; not needed here.

## Inputs, outputs, config

All bodies are validated with the Zod schemas in `packages/shared/src/`; errors come back as `{ "error": "..." }` (400 invalid input, 404 unknown id, 413 too large, 502 vision unreachable).

| Endpoint                                     | Input                                                                                                                                           | Output                                                                                                                                                                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/sessions`                         | JSON `{label?, source?: upload\|webrtc\|smoke}`                                                                                                 | 201 session `{id, label, source, started_at, ended_at, frame_count}`                                                                                                                                                         |
| `GET /api/sessions`, `GET /api/sessions/:id` | —                                                                                                                                               | session(s), newest first                                                                                                                                                                                                     |
| `DELETE /api/sessions/:id`                   | —                                                                                                                                               | 204; rows (cascade) then the session's folder are deleted                                                                                                                                                                    |
| `POST /api/frames`                           | multipart: `image` (JPEG/PNG ≤ 10 MB), `session_id`, `captured_at?` (ISO-8601, default now)                                                     | 201 `{status: "stored", frame_id, phash, nearest_distance, timings_ms: {vision, store, total}}` · 200 `{status: "already_stored", frame_id}` · 200 `{status: "dropped", drop_reason, phash, nearest_distance, timings_ms}`   |
| `GET /api/frames/:id`                        | —                                                                                                                                               | frame: time, size, quality numbers, `enhanced`, `ocr_text`, `ocr_conf`, `objects`, `image_url`, `thumb_url` (no embedding, no file paths)                                                                                    |
| `GET /api/frames/:id/image`, `/thumb`        | —                                                                                                                                               | the JPEG/PNG file, the 320-px JPEG thumbnail                                                                                                                                                                                 |
| `GET /api/search/time`                       | query: `from?`, `to?` (ISO-8601, inclusive), `session_id?` (missing = all sessions), `limit?` (1–100, default 20)                               | 200 `{results: Frame[]}` newest first · 400 bad date / `from > to` / bad limit · 404 unknown session                                                                                                                         |
| `GET /api/search/text`                       | query: `q` (1–200 chars; words ANDed, `or`, `-word`, `"phrase"`), `session_id?`, `from?`, `to?` (D-058), `limit?` (1–100, default 20)           | 200 `{results: Frame[]}` best match first (ties → newest) · 400 missing/blank/too long `q`, bad limit · 404 unknown session                                                                                                  |
| `GET /api/search/semantic`                   | query: `q` (1–200 chars, EN or FR), `session_id?`, `from?`, `to?` (D-058), `limit?` (1–100, default 20), `min_similarity?` (-1–1)               | 200 `{results: (Frame & {similarity})[]}` most similar first, only ≥ cutoff · 400 bad `q`/limit/cutoff · 404 unknown session · 502 vision unreachable                                                                        |
| `GET /api/search/hybrid`                     | query: `q` (1–200 chars, EN or FR), `session_id?`, `from?`, `to?` (ISO-8601, inclusive), `limit?` (1–100, default 20), `min_similarity?` (-1–1) | 200 `{results: (Frame & {score, similarity\|null, matched_by})[]}` best fused score first; `[]` when neither list finds anything · 400 bad `q`/dates/`from > to`/limit/cutoff · 404 unknown session · 502 vision unreachable |
| `GET /api/retention`                         | —                                                                                                                                               | 200 `{retention_minutes, interval_seconds, last_run: {at, cutoff, deleted}\|null}`                                                                                                                                           |
| `POST /api/retention/run`                    | —                                                                                                                                               | 200 `{at, cutoff, deleted}` (frames captured before `cutoff` are gone, rows + files)                                                                                                                                         |
| `POST /api/retention/settings`               | JSON `{retention_minutes: 1–1440}` (strict)                                                                                                     | 200 the same object as `GET /api/retention`. Runs retention at once with the new limit, which lasts until the API restarts (D-059); bad body → 400                                                                           |
| `DELETE /api/data`                           | —                                                                                                                                               | 200 `{sessions, frames}`: **everything** deleted (sessions, frames, questions, alerts, files)                                                                                                                                |

- Env (validated in `apps/api/src/config.js`): `DATABASE_URL`, `VISION_URL`, `FRAMES_DIR` (default `/data/frames`), `RETENTION_MINUTES` (default 60), `RETENTION_INTERVAL_SECONDS` (default 60, D-034), `SEMANTIC_MIN_SIMILARITY` (default 0.24, D-032), `PORT`.
- Migrations: `npm run migrate -w apps/api` (needs `DATABASE_URL`); the API also runs them at startup.

## How to run and check it

```bash
make up
make verify PHASE=2        # doc checks + migration checks + storage + ingest + search + retention smoke (wipes the dev DB)
docker compose exec -T api node apps/api/scripts/check-storage.js   # storage check alone
node scripts/smoke/phase2.js ingest   # upload the fixtures through the API, compare with phase2-expected.json
node scripts/smoke/phase2.js time     # seed frames at known times, check the time-range search
curl 'localhost:3000/api/search/time?limit=5'   # latest 5 frames, all sessions
node scripts/smoke/phase2.js text     # seed the sign frames, check the OCR full-text search
curl 'localhost:3000/api/search/text?q=sortie'  # frames whose OCR text contains "sortie"
node scripts/smoke/phase2.js semantic # seed flower/temple/sign/bus, check EN + FR semantic search
curl 'localhost:3000/api/search/semantic?q=une%20fleur'  # frames that look like a flower, with similarity
node scripts/smoke/phase2.js hybrid   # seed signs/flower/temple/bus, check text + picture fusion
curl 'localhost:3000/api/search/hybrid?q=un%20panneau%20sortie'  # OCR + CLIP fused, with score and matched_by
curl -F image=@services/vision/fixtures/bus.jpg -F session_id=<id> localhost:3000/api/frames   # one frame by hand
node scripts/smoke/phase2.js retention  # old frames deleted, new kept, then DELETE ALL (erases everything!)
curl localhost:3000/api/retention     # settings + last run
docker compose exec postgres psql -U blindassist -c '\d frames'   # look at the table yourself
```

`make verify PHASE=2` also checks this document (no Docker needed for that part): the required sections and endpoints are present, and every apps/, packages/, scripts/ or services/ path written here in backticks exists, so a renamed file fails verify until the doc is fixed.

## Likely instructor questions

Mirrored in `docs/DEFENSE.md` → "Database & search".

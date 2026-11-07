# Database & search (multimedia memory)

> Phase 2. Plain-language explanation of how frames are stored and found again. Decisions: D-006, D-021…D-024, D-026…D-028 in `docs/DECISIONS.md`.

## What it does (2–3 sentences)

PostgreSQL (with the pgvector extension) is the system's memory. Every frame the vision service decides to **keep** becomes one row in `frames`: when it was seen, its quality numbers, the text read on it, the objects detected, and a 512-number CLIP vector that describes what it looks like. The image itself and a small thumbnail are files on the `frames` Docker volume, and the row stores their paths. One database answers all three kinds of search: by **time**, by **text** (full-text index on the OCR text), and by **meaning** (vector index on the CLIP embedding).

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
    char64 content_sha256 UK "idempotent ingest"
    text image_path
    text thumb_path
    char16 phash "dedupe"
    real sharpness
    real brightness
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
    text language "en | fr"
    text question "text only, no audio"
    text answer
    bigint_array evidence_frame_ids
    jsonb latency_ms
    smallint feedback "-1 | 1"
  }
  alerts {
    bigint id PK
    bigint session_id FK
    bigint frame_id FK "SET NULL if frame expires"
    text kind
    text message
  }
```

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
| (computed by Postgres)                                    | `tsv` = `to_tsvector('simple', ocr_text)`                                                 |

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

_(Ingest sequence added in P2-T03.)_

## File-by-file walkthrough

| File                                   | Job                                                 | Key idea                                                                  |
| -------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------- |
| `apps/api/migrations/001_sessions.sql` | `sessions` table                                    | Everything belongs to a session; deleting it cascades.                    |
| `apps/api/migrations/002_frames.sql`   | `frames` table + its 5 indexes                      | One row per kept frame; `tsv` is generated, `embedding` is `vector(512)`. |
| `apps/api/migrations/003_qa_log.sql`   | `qa_log` table (used in Phase 6)                    | Stores the question _text_, never audio.                                  |
| `apps/api/migrations/004_alerts.sql`   | `alerts` table (used in Phase 8)                    | `frame_id` becomes NULL when retention deletes the frame.                 |
| `apps/api/src/config.js`               | Reads and checks env variables with Zod             | Bad config stops the API at startup with a clear message.                 |
| `apps/api/src/db/pool.js`              | The one `pg` connection pool                        | Reuses a few connections instead of reconnecting per query.               |
| `apps/api/src/db/migrate.js`           | Migration runner                                    | Runs each `.sql` file once, in order, in a transaction, under a lock.     |
| `apps/api/src/index.js`                | Starts the API                                      | Runs migrations **before** listening, so requests always see the schema.  |
| `apps/api/src/storage/thumbnail.js`    | Image size/format + 320 px JPEG thumbnail (`sharp`) | Reads only the header for the size; thumbnails keep the aspect ratio.     |
| `apps/api/src/storage/frameFiles.js`   | Write / read / delete frame files                   | Paths come only from the session id + sha256; tmp file + rename = atomic. |
| `apps/api/scripts/check-storage.js`    | Storage smoke check (runs in the api container)     | Write → read back → thumbnail size → path escape refused → delete.        |

## Algorithms explained simply

### Migration runner (D-027)

- **Problem:** the database schema must be created on a fresh machine and updated on an old one, without anyone typing SQL.
- **How:** the schema is a list of numbered files. A table `schema_migrations` lists the files that already ran. At startup the API takes a lock (`pg_advisory_lock`, so two API processes cannot migrate at the same time), lists the files in name order, and runs only the ones not yet listed, each inside `BEGIN … COMMIT`. If a file fails, `ROLLBACK` undoes it and the API refuses to start.
- **Why forward-only:** to change the schema we add a new file (`005_...sql`); old files are never edited, so every database ends up in the same state.

### Generated tsvector (full-text, D-021)

- A `tsvector` is the text turned into a sorted list of words (`"EXIT  Open"` → `'exit' 'open'`). `GENERATED ALWAYS AS (...) STORED` means Postgres recomputes it whenever `ocr_text` changes, so the API can never forget to update it.
- The `simple` config only lower-cases and splits words. We do not use the English or French dictionaries because the OCR text mixes both languages and a stemmer for one language damages words of the other. Accents are kept as they are (`unaccent` is postponed: Postgres only allows IMMUTABLE functions in generated columns).

### Vector index (semantic, HNSW + cosine)

- Each frame has a 512-number CLIP vector; a question is turned into a vector in the same space. "Most similar" = smallest **cosine distance** (`<=>` in pgvector), i.e. the smallest angle between the two arrows. CLIP vectors are compared by direction, not length, so cosine is the right measure.
- Checking every row works for hundreds of frames but not for many thousands. **HNSW** builds a layered "small-world" graph in which each vector is linked to its near neighbours, so the search hops from neighbour to neighbour towards the query instead of scanning everything. It is approximate (it may very rarely miss the true best match) but fast, and needs no training step (unlike IVFFlat).

### Frame files on disk (P2-T02, D-022)

- **Layout:** `/data/frames/<session id>/<sha256>.jpg` and `<sha256>.thumb.jpg`. The database stores the part after `/data/frames/`. One folder per session means deleting a session (or retention) is one folder removal.
- **Why the sha256 as file name:** the same bytes always get the same name, so a repeated upload can never create a second copy, and the name contains only `0-9a-f` (no user text in paths). `frameFiles.js` also checks every resolved path stays inside `FRAMES_DIR`, so `../../etc/passwd` is refused.
- **Atomic write:** the file is written to `name.tmp-xxxx` and then renamed. Inside one folder a rename is atomic: anyone reading sees no file or the full file, never half an image, even if the API crashes mid-write.
- **Thumbnail:** `sharp` (libvips) shrinks to 320 px wide, JPEG quality 70 (~10 KB instead of ~50 KB). It is made once at ingest, not on every dashboard request.

## Inputs, outputs, config

- Env (validated in `apps/api/src/config.js`): `DATABASE_URL`, `VISION_URL`, `FRAMES_DIR` (default `/data/frames`), `RETENTION_MINUTES` (default 60), `PORT`.
- Migrations: `npm run migrate -w apps/api` (needs `DATABASE_URL`); the API also runs them at startup.

## How to run and check it

```bash
make up
make verify PHASE=2        # migration checks + storage check
docker compose exec -T api node apps/api/scripts/check-storage.js   # storage check alone
docker compose exec postgres psql -U blindassist -c '\d frames'   # look at the table yourself
```

## Likely instructor questions

Mirrored in `docs/DEFENSE.md` → "Database & search".

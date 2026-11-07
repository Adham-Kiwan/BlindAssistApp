# Defense cheat-sheet (instructor Q&A)

Short, honest answers to questions an instructor is likely to ask, grouped by service. Add entries as each service is built. Keep answers in your own words — you must be able to explain every line.

## Whole system

- **Why WebRTC instead of RTSP/HLS?** Sub-second latency, built into phones and browsers, no plugin. HLS adds several seconds; RTSP is not browser-friendly. MediaMTX accepts WebRTC (WHIP) and offers WebRTC (WHEP) and RTSP (for ffmpeg).
- **Why a separate Python service?** OpenCV, Tesseract, YOLO and CLIP are Python-first; Express stays the orchestrator.
- **How do you guarantee the assistant never says "safe"?** Three layers: prompt instruction, abstain-before-call when evidence is weak, and a banned-phrase filter in English and French that replaces the answer with a fixed "I'm not sure" message. Verified with adversarial prompts in Phase 9.
- **Privacy?** No face recognition, no audio stored, retention job deletes old frames, delete-all button, consenting testers only.

## Per service (fill in as you build)

- Vision (details: `docs/services/vision.md`):
  - **Why variance of the Laplacian for blur?** The Laplacian reacts to edges; a sharp image has many strong edges so its response varies a lot, a blurry one barely varies. It is one OpenCV call, a few milliseconds, and easy to explain. We normalise the contrast first, otherwise a perfectly focused dark frame scores as blurry (we hit exactly this bug on the dark fixture).
  - **Why a perceptual hash instead of comparing pixels or an md5?** md5 changes completely when one pixel changes (sensor noise, JPEG). The pHash keeps only the coarse layout (low-frequency DCT) as 64 bits, so the same scene gives almost the same bits; two frames within 8 bits differ are "the same scene". Comparing is a single XOR, so it is nearly free.
  - **Why do bad frames not reach YOLO/CLIP?** Heat and speed. Quality and hash cost milliseconds; OCR/YOLO/CLIP cost hundreds. At ~1 fps most frames of a still scene are duplicates, so most frames are rejected cheaply.
  - **What do gamma, CLAHE and unsharp mask do?** Gamma lifts dark tones; CLAHE boosts contrast locally in small tiles with a limit so noise is not blown up; unsharp mask adds back (image − blurred) to sharpen edges. If a frame is almost black or totally blurred we do not enhance, we drop it: the information is gone and enhancing would invent detail.
  - **Why crop each text line before OCR?** Tesseract binarises the whole frame with one global threshold; on a white-on-green sign over a light wall the letters merged with the wall and it read nothing. Cropping each text line and thresholding inside the crop (text = minority colour → black) fixed it.
  - **Why is OCR behind a gate?** Tesseract is slow and hallucinates words in textless images. A cheap shape test (letters merge into wide, short blobs after horizontal smearing) decides whether to run it.
  - **Why CLIP, and how does French work?** CLIP embeds images and text in the same 512-d space, so a question can be compared directly with frame vectors (no extra LLM call). The English text encoder fails on French, so we use the multilingual text model trained to match it ("une fleur" lands next to "a flower").
  - **Is there face recognition?** No. YOLO only detects the generic class "person" among 80 COCO classes; there is no face model and nothing identifies anyone.
  - **Why is the service stateless?** The caller passes the last kept hashes. The service restarts safely, holds no data, and Phase 2's database is the single source of truth.
  - **How did you check it works without unit tests?** `check_fixtures.py` runs every stage on fixtures whose correct result is written in `fixtures/expected.json` (blurry, dark, duplicate, EN/FR signs, a bus, a flower) and fails with exit code 1 if anything is off; `make verify PHASE=1` runs it. Limit: fixtures are synthetic, real footage is evaluated in Phase 9.
- Database & search (details: `docs/services/database.md`):
  - **Why no ORM?** Every query is plain SQL in the code, so I can show and explain exactly what runs. An ORM hides the SQL and adds a library to learn; the schema is small (4 tables).
  - **How is the schema created and updated?** Numbered `.sql` migration files. The API runs the ones not yet listed in `schema_migrations` at startup, each in a transaction and under an advisory lock. Old files are never edited; a change is a new file.
  - **What is a generated tsvector column?** Postgres turns `ocr_text` into a list of normalised words and keeps it up to date by itself. A GIN index on it makes "which frames contain the word _sortie_" fast.
  - **Why the `simple` text config and not English/French?** Signs mix both languages; a stemmer for one language damages words of the other. `simple` only lower-cases and splits, which is predictable for short sign text.
  - **Why HNSW with cosine distance?** CLIP vectors are compared by angle (cosine). HNSW is a graph index that finds near neighbours without scanning every row and, unlike IVFFlat, needs no training on existing data, so it works from the first frame.
  - **Why is the embedding column `vector(512)`?** The CLIP ViT-B-32 image and multilingual text models both output 512 numbers in the same space, so a text question can be compared directly with stored frames.
  - **Where are the images, and why not in the database?** Files on a Docker volume, one folder per session, named by their sha256; the row stores the path. Postgres stays small and fast for search, and files are served or deleted directly.
  - **What if the API crashes while writing a file?** It writes to a temporary name and renames at the end. A rename is atomic, so there is never a half-written image under the real name.
  - **Could a client write files anywhere on the server?** No. Paths are built only from the numeric session id and the hex hash, and every path is checked to stay inside the frames folder (the storage check tries `../../etc/passwd` and expects a refusal).
  - **How is ingest idempotent?** The API fingerprints the uploaded bytes with sha256. Same bytes → same fingerprint → it answers `already_stored` with the existing id, without calling vision. A `UNIQUE` constraint plus `INSERT … ON CONFLICT DO NOTHING` covers two identical uploads arriving at the same moment.
  - **What is the difference between the sha256 and the perceptual hash?** sha256 detects the _same file_; one changed byte gives a totally different value. The pHash detects the _same scene_ despite noise or JPEG changes. Re-sent uploads are caught by sha256, a camera pointing at the same thing by the pHash.
  - **Why are dropped frames not stored?** The brief says to keep only what is needed: a duplicate adds nothing and an unrecoverable frame has no usable information. The reply still says why it was dropped, which is enough for statistics.
  - **Why does dedupe only look at the same session?** A scene seen in an earlier walk must not stop us from remembering it today. The smoke check proves it: the dark sign is a duplicate in session A but stored (enhanced) in session B.
  - **What if the API crashes between writing the file and inserting the row?** Files are written first, so a row never points at a missing file. A failed insert deletes the files; `make verify` checks that files = 2 × rows (no orphans).
  - **How do you validate data at the boundaries?** Zod schemas in `packages/shared`: upload fields, the vision reply (a mirror of the Python Pydantic model), every API reply. multer checks the file type and the 10 MB limit.
  - **Why does time search return newest first?** The typical question is "what did I just see?"; the most recent frames are the most useful, and `LIMIT` then keeps the latest N.
  - **Why are both ends of the window inclusive?** A frame taken exactly at the boundary belongs to the moment the user asked about; dropping it would be a surprising off-by-one. The smoke check tests exactly this.
  - **Why `timestamptz` and not a plain timestamp?** It stores an absolute instant (UTC inside) and accepts times with any offset, so the phone, the API container and the dashboard cannot disagree about time zones.
  - **Which index does the time query use, and how would you check?** `frames_session_time` for one session, `frames_captured_at` for all sessions. `EXPLAIN SELECT …` in psql shows the plan; with only a few rows Postgres scans the table instead, which is cheaper at that size.
  - **How do optional filters work without building SQL strings?** A missing value is sent as `NULL` and each condition is written `($1 IS NULL OR captured_at >= $1)`, so a missing filter is always true. Values are always parameters, never pasted into SQL (no injection).
  - **Why a tsvector search and not `ocr_text ILIKE '%exit%'`?** `ILIKE '%…%'` reads every row's text and also matches inside words (`exit` in `exiting`). The tsvector is a list of whole words with a GIN index, so lookup is fast and matches real words; it also supports AND/OR/NOT and a relevance score.
  - **Why `websearch_to_tsquery` and not `to_tsquery`?** `to_tsquery` expects its own syntax (`exit & sortie`) and throws an error on normal text like `exit sortie` or a stray `!`. `websearch_to_tsquery` accepts anything a person types (like a search engine: quotes, `or`, `-word`), so user text can never cause a 500.
  - **What does `ts_rank` measure?** How well a frame's words match the query: more of the query's words, appearing more often, give a higher score. Equal scores are ordered newest first, then by id, so the result order never changes between runs.
  - **What is a GIN index?** An inverted index: for every word, the list of rows that contain it, like a book's index. "Which frames contain _sortie_?" becomes one lookup instead of reading every frame.
  - **Does `EXIT` find `exit`? Does `securite` find `sécurité`?** Case yes: the `simple` config lower-cases both the stored text and the query. Accents no: `unaccent` cannot be used in a generated column (not IMMUTABLE), so it is postponed (D-021); semantic search covers misspelled or misread words.
  - **Why `ORDER BY captured_at DESC, id DESC`?** Two frames can have the same time; the id makes the order deterministic.
  - **Why no `OFFSET` paging?** Not needed yet: the limit is at most 100 and a user asks about a short window. For a long timeline, the next page would be "frames before the last time you saw" (keyset), which stays fast, unlike a large `OFFSET`.
  - **What if `from` is after `to`?** Zod refuses the query with 400 before any SQL runs; an unknown session gives 404; an empty window is a normal empty list.
  - **How can a French question find a picture?** CLIP puts pictures and sentences in one 512-number space where "a photo of a flower" and a flower picture point the same way. We use a multilingual text model trained so that `une fleur` lands next to `a flower`, so one image vector per frame serves both languages.
  - **What is cosine similarity, and why is it just a dot product here?** It measures the angle between two vectors (1 = same direction, 0 = unrelated). Cosine = dot product ÷ (length × length); our vectors are normalised to length 1, so it is just the dot product. pgvector's `<=>` gives the cosine _distance_ = 1 − similarity.
  - **Why a similarity cutoff?** Vector search always returns a "nearest" frame, even for something never seen ("an elephant" would return the flower). Below 0.24 we return nothing, so the assistant can say "I'm not sure" instead of inventing (product rule). The value was calibrated: right matches scored 0.261–0.296 on the fixtures, wrong ones at most 0.218; Phase 9 recalibrates on real footage.
  - **Why are CLIP scores so low (0.3 = good)?** Image and text vectors come from different encoders and never align perfectly; what matters is the _ranking_ and the gap between right and wrong matches, not the absolute number.
  - **Why HNSW and not checking every row?** A full scan is exact but grows with the number of frames. HNSW hops through a graph of near neighbours and visits only a few hundred vectors; it is approximate, needs no training step, and the cutoff then filters its candidates.
  - **What does semantic search miss?** Fine text: `un panneau sortie` does not reach the cutoff on the sign picture. That is why we also have OCR text search, and why hybrid search (P2-T07) merges both lists.
- Streaming: _(Phase 3)_
- Mobile: _(Phase 4, 7)_
- Dashboard: _(Phase 5)_
- Assistant: _(Phase 6)_
- Bonus: _(Phase 8)_
- Evaluation: _(Phase 9)_

-- P2-T01: one row per KEPT frame (dropped frames are never stored, D-026).
-- Columns follow the vision service's /analyze response (services/vision/app/schemas.py).
CREATE TABLE frames (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id          bigint      NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  captured_at         timestamptz NOT NULL,                 -- when the camera saw it (used by search + retention)
  ingested_at         timestamptz NOT NULL DEFAULT now(),   -- when the API stored it

  -- Idempotency: the same bytes uploaded twice map to the same row (D-026).
  content_sha256      char(64)    NOT NULL UNIQUE CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),

  -- Files on the `frames` volume, relative to FRAMES_DIR (P2-T02).
  image_path          text        NOT NULL,
  thumb_path          text        NOT NULL,
  width               integer     NOT NULL,
  height              integer     NOT NULL,
  bytes               integer     NOT NULL,

  -- Duplicate check: 64-bit perceptual hash as 16 hex characters.
  phash               char(16)    NOT NULL CHECK (phash ~ '^[0-9a-f]{16}$'),
  nearest_distance    smallint,                             -- NULL = there was no history to compare with

  -- quality.*
  sharpness           real        NOT NULL,
  brightness          real        NOT NULL,
  contrast            real        NOT NULL,
  clipped_dark        real        NOT NULL,
  clipped_bright      real        NOT NULL,
  quality_labels      text[]      NOT NULL DEFAULT '{}',

  -- enhancement (NULL in /analyze = nothing needed fixing)
  enhanced            boolean     NOT NULL DEFAULT false,
  enhancement_applied text[]      NOT NULL DEFAULT '{}',

  -- ocr.*
  ocr_ran             boolean     NOT NULL DEFAULT false,
  ocr_text            text        NOT NULL DEFAULT '',
  ocr_conf            real,
  ocr_words           jsonb       NOT NULL DEFAULT '[]',

  objects             jsonb       NOT NULL DEFAULT '[]',    -- [{label, confidence, bbox}] from YOLO
  embedding           vector(512) NOT NULL,                 -- CLIP image vector (normalised)
  vision_timings_ms   jsonb       NOT NULL DEFAULT '{}',    -- per-stage timings, reported in Phase 9

  -- Full-text search: Postgres keeps this column in sync with ocr_text by itself (D-021: 'simple' config).
  tsv                 tsvector    GENERATED ALWAYS AS (to_tsvector('simple', ocr_text)) STORED
);

-- Time search inside a session and "last 20 kept hashes" both read newest-first per session.
CREATE INDEX frames_session_time ON frames (session_id, captured_at DESC);
-- Retention deletes by age across all sessions.
CREATE INDEX frames_captured_at ON frames (captured_at);
-- Full-text: GIN maps each word to the rows that contain it.
CREATE INDEX frames_tsv ON frames USING gin (tsv);
-- Semantic search: HNSW graph for fast approximate nearest neighbours by cosine distance (<=>).
CREATE INDEX frames_embedding_hnsw ON frames USING hnsw (embedding vector_cosine_ops);
-- Object filters such as objects @> '[{"label":"bus"}]'.
CREATE INDEX frames_objects ON frames USING gin (objects jsonb_path_ops);

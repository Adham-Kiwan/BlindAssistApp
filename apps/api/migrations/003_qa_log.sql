-- P2-T01: one row per question asked to the assistant (filled in Phase 6). No audio is stored (D-024).
CREATE TABLE qa_log (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id         bigint      REFERENCES sessions (id) ON DELETE CASCADE,
  asked_at           timestamptz NOT NULL DEFAULT now(),
  language           text        NOT NULL CHECK (language IN ('en', 'fr')),
  question           text        NOT NULL,                -- the transcribed text, never the audio
  answer             text        NOT NULL,
  confidence         real,
  evidence_frame_ids bigint[]    NOT NULL DEFAULT '{}',   -- no foreign key: frames may be deleted by retention
  provider           text        NOT NULL,                -- gemini | claude | openai | mock
  latency_ms         jsonb       NOT NULL DEFAULT '{}',   -- per-stage timings (Phase 6/9)
  feedback           smallint    CHECK (feedback IN (-1, 1))  -- thumbs down / up from the dashboard
);

CREATE INDEX qa_log_asked_at ON qa_log (asked_at DESC);

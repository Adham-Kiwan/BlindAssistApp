-- P2-T01: a session = one continuous use of the camera (one walk, one demo, one smoke-test run).
-- Frames, questions and alerts all belong to a session, so deleting a session deletes everything in it.
CREATE TABLE sessions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  label      text        NOT NULL DEFAULT '',          -- free text shown on the dashboard ("demo", "smoke-...")
  source     text        NOT NULL DEFAULT 'upload'     -- where frames come from
             CHECK (source IN ('upload', 'webrtc', 'smoke')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz                               -- NULL while the session is still running
);

-- P2-T01: proactive warnings ("there may be a closed door ahead"), filled in Phase 8.
CREATE TABLE alerts (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id bigint      REFERENCES sessions (id) ON DELETE CASCADE,
  frame_id   bigint      REFERENCES frames (id) ON DELETE SET NULL,  -- keep the alert even if the frame expires
  created_at timestamptz NOT NULL DEFAULT now(),
  kind       text        NOT NULL,      -- e.g. closed_door, stairs, obstacle
  message    text        NOT NULL,      -- hedged wording, never "safe"
  confidence real
);

CREATE INDEX alerts_created_at ON alerts (created_at DESC);

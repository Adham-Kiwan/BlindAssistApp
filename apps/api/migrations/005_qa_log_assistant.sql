-- P6-T10: what the assistant needs to log besides the P2-T01 columns.
--   intent  live (newest frame) or memory (search), from assistant/intent.js
--   guard   why the answer is what it is (ok, abstained, banned_phrase, …), from guardrails.js
-- provider may now also be 'none': no AI call was made because the evidence was weak.
ALTER TABLE qa_log
  ADD COLUMN intent text NOT NULL DEFAULT 'live' CHECK (intent IN ('live', 'memory')),
  ADD COLUMN guard  text NOT NULL DEFAULT 'ok'
    CHECK (guard IN ('ok', 'abstained', 'banned_phrase', 'low_confidence', 'no_evidence', 'provider_busy'));

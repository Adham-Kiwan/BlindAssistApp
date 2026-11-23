-- D-064: a new guard reason, daily_limit = the AI provider's daily quota is used up (the Gemini free
-- tier allows 20 requests per day). The CHECK from 005 is replaced by one that also allows it.
ALTER TABLE qa_log DROP CONSTRAINT qa_log_guard_check;
ALTER TABLE qa_log ADD CONSTRAINT qa_log_guard_check
  CHECK (guard IN ('ok', 'abstained', 'banned_phrase', 'low_confidence', 'no_evidence', 'provider_busy',
                   'daily_limit'));

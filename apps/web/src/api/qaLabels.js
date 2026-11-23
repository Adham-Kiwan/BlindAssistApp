// Plain-words labels for the assistant's guard reasons (P6-T13), shown next to each answer so a
// sighted tester can see WHY the assistant answered "I'm not sure" (guardrails.js, D-062).
export const GUARD_LABELS = {
  ok: 'answered',
  abstained: 'no good evidence: AI not asked',
  banned_phrase: 'blocked: unsafe wording',
  low_confidence: 'replaced: AI was unsure',
  no_evidence: 'replaced: no frame cited',
  provider_busy: 'AI service busy',
  daily_limit: 'daily AI limit used up',
};

/** "1.8 s" or "640 ms" for a duration in milliseconds. */
export function formatMs(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

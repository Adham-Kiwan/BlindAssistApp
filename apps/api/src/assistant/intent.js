// Intent split (P6-T02): is the question about what the camera sees NOW, or about the past?
//
//   live   "What is in front of me?"           → look at the newest frame of the stream
//   memory "What was written on the door?"     → search everything stored (hybrid search)
//
// Plain rules, no AI: a time phrase ("a minute ago") always means memory; otherwise past-tense
// cue words decide. Everything else is live, because "what do you see?" is the most common
// question and the newest frame is the cheapest, most relevant evidence for it.

// Past-tense cue words per language, matched as whole words, case-insensitive, accents optional.
const MEMORY_CUES = {
  en: [
    'was',
    'were',
    'did',
    'had',
    'saw',
    'seen',
    'passed',
    'went',
    'earlier',
    'before',
    'ago',
    'last time',
    'remember',
    'previous',
    'previously',
  ],
  fr: [
    '[eé]tait',
    '[eé]taient',
    'avait',
    'avaient',
    'ai-je',
    "j['’]ai",
    'vu',
    'vue',
    'vus',
    'pass[eé]e?s?',
    'crois[eé]e?s?',
    'disait',
    'avant',
    "tout [aà] l['’]heure",
    'plus t[oô]t',
    'souviens',
    'rappelle',
    'pr[eé]c[eé]dente?',
  ],
};

const PATTERNS = {
  en: new RegExp(String.raw`(?<!\p{L})(?:${MEMORY_CUES.en.join('|')})(?!\p{L})`, 'iu'),
  fr: new RegExp(String.raw`(?<!\p{L})(?:${MEMORY_CUES.fr.join('|')})(?!\p{L})`, 'iu'),
};

/**
 * Decide whether a question is about the live view or about memory.
 * @param {string} question
 * @param {'en' | 'fr'} lang
 * @param {{ from: Date, to: Date } | null} timeWindow  the result of parseTimeWindow
 * @returns {{ intent: 'live' | 'memory', reason: string }}  reason = why, for the log and the docs
 */
export function classifyIntent(question, lang, timeWindow) {
  if (timeWindow) return { intent: 'memory', reason: 'time phrase' };
  const cue = PATTERNS[lang].exec(question);
  if (cue) return { intent: 'memory', reason: `past-tense word "${cue[0]}"` };
  return { intent: 'live', reason: 'no time phrase or past-tense word' };
}

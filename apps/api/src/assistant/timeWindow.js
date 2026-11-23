// Rule-based EN/FR time-window parser (P6-T01, D-010).
//
// "What was written on the door a minute ago?" → only look at frames captured about one minute
// before now. No AI is needed: the phrases people use for "when" are few, so a short table of
// regular expressions covers them and every result can be explained by pointing at one row.
//
// The rows are tried in order and the FIRST match wins, so the more specific phrases come first
// ("in the last 5 minutes" before "5 minutes"). Patterns are matched on the original question
// (case-insensitive, accents optional), so the matched phrase can be cut out and the rest of the
// question keeps its accents for the search.

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

// Number words → value. "a few"/"quelques" is read as 3 and "a couple of" as 2: rough, but the
// window around an "N minutes ago" is wide anyway (see agoWindow).
const NUMBER_WORDS = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6, // the same word in French, so one entry serves both
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  'a couple of': 2,
  'a few': 3,
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  quelques: 3,
};

// Regex pieces. `[eé]` and `['’]` let people type with or without accents and with either apostrophe.
const EN_NUMBER = String.raw`(\d+|a couple of|a few|an|a|one|two|three|four|five|six|seven|eight|nine|ten)`;
const FR_NUMBER = String.raw`(\d+|quelques|une|un|deux|trois|quatre|cinq|six|sept|huit|neuf|dix)`;
const EN_UNIT = String.raw`(seconds?|secs?|minutes?|mins?|hours?)`;
const FR_UNIT = String.raw`(secondes?|minutes?|mins?|heures?)`;
const LAST_FR = String.raw`derni[eè]res?`;

/**
 * One row of the table.
 * @typedef {{ lang: 'en' | 'fr', pattern: RegExp, window: (match: RegExpExecArray, now: Date) => { from: Date, to: Date } }} Rule
 */

/** @type {Rule[]} */
const RULES = [
  // --- "in the last 5 minutes" / "dans les 5 dernières minutes": from N units ago up to now ---
  {
    lang: 'en',
    pattern: rx(String.raw`(?:in|during|over|within) the (?:last|past) ${EN_NUMBER} ${EN_UNIT}`),
    window: (m, now) => lastWindow(now, count(m[1]) * unitMs(m[2])),
  },
  {
    lang: 'fr',
    pattern: rx(
      String.raw`(?:dans|pendant|durant|au cours) (?:les|des) ${FR_NUMBER} ${LAST_FR} ${FR_UNIT}`,
    ),
    window: (m, now) => lastWindow(now, count(m[1]) * unitMs(m[2])),
  },
  // "in the last minute" / "dans la dernière minute" (no number = one unit)
  {
    lang: 'en',
    pattern: rx(String.raw`(?:in|during|over|within) the (?:last|past) ${EN_UNIT}`),
    window: (m, now) => lastWindow(now, unitMs(m[1])),
  },
  {
    lang: 'fr',
    pattern: rx(String.raw`(?:dans|pendant|durant|au cours de) la derni[eè]re ${FR_UNIT}`),
    window: (m, now) => lastWindow(now, unitMs(m[1])),
  },

  // --- "just now" / "à l'instant": the last 30 seconds. Not "right now": that asks about the
  // live view ("what is in front of me right now?"), not about memory. ---
  {
    lang: 'en',
    pattern: rx(String.raw`just now|a (?:moment|second) ago|a few seconds ago`),
    window: (_m, now) => lastWindow(now, 30 * SECOND),
  },
  {
    lang: 'fr',
    pattern: rx(
      String.raw`[aà] l['’]instant|il y a un instant|il y a quelques secondes|juste maintenant`,
    ),
    window: (_m, now) => lastWindow(now, 30 * SECOND),
  },

  // --- "2 minutes ago" / "il y a deux minutes": a window around that moment ---
  {
    lang: 'en',
    pattern: rx(String.raw`${EN_NUMBER} ${EN_UNIT} ago`),
    window: (m, now) => agoWindow(now, count(m[1]) * unitMs(m[2])),
  },
  {
    lang: 'fr',
    pattern: rx(String.raw`il y a ${FR_NUMBER} ${FR_UNIT}`),
    window: (m, now) => agoWindow(now, count(m[1]) * unitMs(m[2])),
  },

  // --- "earlier" / "tout à l'heure": the last 15 minutes ---
  {
    lang: 'en',
    pattern: rx(String.raw`earlier|a (?:little )?while ago|not long ago|recently`),
    window: (_m, now) => lastWindow(now, 15 * MINUTE),
  },
  {
    lang: 'fr',
    pattern: rx(String.raw`tout [aà] l['’]heure|plus t[oô]t|il y a (?:un moment|peu)|r[eé]cemment`),
    window: (_m, now) => lastWindow(now, 15 * MINUTE),
  },

  // --- "today" / "aujourd'hui": since midnight on the API's clock ---
  {
    lang: 'en',
    pattern: rx(String.raw`today|this morning|this afternoon`),
    window: (_m, now) => ({ from: midnight(now), to: now }),
  },
  {
    lang: 'fr',
    pattern: rx(String.raw`aujourd['’]hui|ce matin|cet apr[eè]s-midi`),
    window: (_m, now) => ({ from: midnight(now), to: now }),
  },
];

/**
 * Find a time phrase in a question and turn it into a time window.
 * @param {string} question
 * @param {'en' | 'fr'} lang  only the rows of this language are tried
 * @param {Date} now  the moment the question was asked (a parameter so scripts can replay it)
 * @returns {{ from: Date, to: Date, phrase: string, rest: string } | null}
 *   `rest` = the question without the phrase (for the search); null = no time phrase found
 */
export function parseTimeWindow(question, lang, now) {
  for (const rule of RULES) {
    if (rule.lang !== lang) continue;
    const match = rule.pattern.exec(question);
    if (!match) continue;
    const { from, to } = rule.window(match, now);
    const rest = (
      question.slice(0, match.index) +
      ' ' +
      question.slice(match.index + match[0].length)
    )
      .replace(/\s+/g, ' ')
      .trim();
    return { from, to, phrase: match[0], rest };
  }
  return null;
}

/** Build a case-insensitive pattern that only matches whole words (no letter right before/after). */
function rx(body) {
  return new RegExp(String.raw`(?<!\p{L})(?:${body})(?!\p{L})`, 'iu');
}

/** "5", "five", "cinq", "a few" → number. */
function count(word) {
  const key = word.toLowerCase();
  if (/^\d+$/.test(key)) return Number(key);
  return NUMBER_WORDS[key] ?? 1;
}

/** "minutes", "sec", "heures" → milliseconds in one unit. */
function unitMs(word) {
  const key = word.toLowerCase();
  if (key.startsWith('s')) return SECOND;
  if (key.startsWith('h')) return HOUR;
  return MINUTE;
}

/** From `durationMs` before now up to now. */
function lastWindow(now, durationMs) {
  return { from: new Date(now.getTime() - durationMs), to: now };
}

/**
 * Around a moment `agoMs` before now. People are vague ("two minutes ago" can mean one or three),
 * so the window is ±50 % of the time, and at least ±15 s so "10 seconds ago" is not a 10 s sliver.
 * The end never goes past now.
 */
function agoWindow(now, agoMs) {
  const halfWidth = Math.max(agoMs * 0.5, 15 * SECOND);
  const center = now.getTime() - agoMs;
  return {
    from: new Date(center - halfWidth),
    to: new Date(Math.min(center + halfWidth, now.getTime())),
  };
}

/** 00:00 of the same day, on the API's clock (the container's TZ). */
function midnight(now) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day;
}

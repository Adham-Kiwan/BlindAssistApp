import { config } from '../config.js';
import { framesInTimeRange } from '../db/searchRepo.js';
import { hybridSearch } from '../search/hybridSearch.js';

// Retrieval for the assistant (P6-T03): pick the few frames the AI may look at, or decide that the
// evidence is too weak to ask the AI at all ("abstain before the call", D-010).
//
//   live question   → the newest 1–2 frames of the streaming session, if they are recent enough
//   memory question → hybrid search (OCR text + CLIP picture) on the question's content words,
//                     limited to the time window when there is one; a question with a time window
//                     but no content words ("what did I see a minute ago?") → the newest frames
//                     of that window

/** At most this many frames go to the AI: enough context, few tokens, one call (D-010). */
const MEMORY_FRAMES = 3;
const LIVE_FRAMES = 2;
/** "What did I see?" with no time phrase looks at the last 15 minutes. */
const DEFAULT_MEMORY_WINDOW_MS = 15 * 60 * 1000;

// Words that say nothing about WHAT to look for: question words, pronouns, articles, common verbs.
// Removing them keeps "what" or "was" from matching stray OCR text, and leaves the words that
// describe the thing ("door", "panneau", "bus") for the search.
const STOP_WORDS = new Set(
  // English
  (
    'what whats which who whom whose where when why how is are was were be been am do does did ' +
    'have has had i me my mine you your we our it its this that these those there here the a an ' +
    'of on in at to for from by with about into near any some see saw seen look looked say said ' +
    'says tell show read write written can could would should will just there thing things ' +
    'front ahead around passed pass went go going me please hey ' +
    // French
    'que quoi quel quelle quels quelles qui quand comment pourquoi est sont etait étaient etaient ' +
    'était ai as avait avaient a ce cet cette ces il elle ils elles je j moi tu toi vous nous on ' +
    'le la les l un une des du de d en au aux sur dans pour par avec y vu vue vus voir vois ' +
    'regarde dit disait dire lis lire ecrit écrit ecrite écrite qu qu-est-ce est-ce ça ca là la ' +
    'devant ici passe passé croisé croise moi-même'
  ).split(/\s+/),
);

/**
 * The content words of a question, in their original spelling.
 * @param {string} text
 * @returns {string[]}
 */
export function contentWords(text) {
  return text
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !STOP_WORDS.has(word.toLowerCase()));
}

/**
 * @typedef {{
 *   frames: object[],   // frames rows (FRAME_COLUMNS), best evidence first
 *   weak: boolean,      // true = do not call the AI, answer "I'm not sure"
 *   reason: string,     // why, for the log and the docs
 *   searchText: string | null,
 * }} Retrieval
 */

/**
 * @param {{
 *   intent: 'live' | 'memory',
 *   question: string,                              // the question without its time phrase
 *   timeWindow: { from: Date, to: Date } | null,
 *   sessionId: number | null,                      // the live session, or the one the caller chose
 *   now: Date,
 * }} input
 * @returns {Promise<Retrieval>}
 */
export async function retrieveEvidence({ intent, question, timeWindow, sessionId, now }) {
  if (intent === 'live') {
    if (!sessionId) return weak('the camera is not streaming');
    const frames = await framesInTimeRange({
      sessionId,
      from: new Date(now.getTime() - config.LIVE_MAX_AGE_SECONDS * 1000),
      to: now,
      limit: LIVE_FRAMES,
    });
    if (frames.length === 0) return weak('no recent frame from the camera');
    return { frames, weak: false, reason: 'newest frames of the stream', searchText: null };
  }

  const words = contentWords(question);
  const from = timeWindow?.from;
  const to = timeWindow?.to ?? now;

  if (words.length === 0) {
    // Nothing to search for, only a time: "what did I see a minute ago?"
    const frames = await framesInTimeRange({
      sessionId: sessionId ?? undefined,
      from: from ?? new Date(now.getTime() - DEFAULT_MEMORY_WINDOW_MS),
      to,
      limit: MEMORY_FRAMES,
    });
    if (frames.length === 0) return weak('no frame in that time window');
    return { frames, weak: false, reason: 'newest frames of the time window', searchText: null };
  }

  const searchText = words.join(' ');
  const found = await hybridSearch({
    q: searchText,
    from,
    to,
    sessionId: sessionId ?? undefined,
    limit: MEMORY_FRAMES,
    // A frame found only by its picture must pass this cutoff; OCR-text matches always count.
    minSimilarity: config.ASK_MIN_SIMILARITY,
  });
  if (found.length === 0) return { ...weak('no frame matched the question'), searchText };
  return {
    frames: found.map((result) => ({
      ...result.row,
      similarity: result.similarity,
      matched_by: result.matchedBy,
    })),
    weak: false,
    reason: 'hybrid search',
    searchText,
  };
}

/** @returns {Retrieval} */
function weak(reason) {
  return { frames: [], weak: true, reason, searchText: null };
}

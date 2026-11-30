// The content words of a question (P6-T03; moved here in P9-T03 so the evaluation scripts can use
// the exact same rule as the assistant without loading the API's settings).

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

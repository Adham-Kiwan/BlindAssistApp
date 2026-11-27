// The wake word (D-069): in a hands-free session the phone hears everything, but only a sentence
// that starts with "Assistant" is a question for the app. Same word in English and French.
// No React Native import: the Phase 7 smoke check tests this file in Node.

// Small words people put before a name ("hey Assistant", « dis Assistant »). At most one is skipped.
const LEAD_INS = ['hey', 'hi', 'ok', 'okay', 'dis', 'he', 'eh'];
// iOS sometimes writes the French feminine form.
const WAKE_WORDS = ['assistant', 'assistante'];

/** Lower case, accents and punctuation removed: "Hé, Assistant !" → "he assistant". */
function simplify(word) {
  return word
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}']/gu, '')
    .toLowerCase();
}

/**
 * Look for the wake word at the start of what was heard.
 * @param {string} heard  the recognizer's text, e.g. "Assistant, what do you see?"
 * @returns {null | { question: string }}  null = not for us; question '' = only the wake word was said
 */
export function matchWakeWord(heard) {
  const words = heard.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  if (words.length > 1 && LEAD_INS.includes(simplify(words[0]))) i = 1;
  if (i >= words.length || !WAKE_WORDS.includes(simplify(words[i]))) return null;
  // Everything after the wake word, without the comma or dash that follows it.
  const question = words
    .slice(i + 1)
    .join(' ')
    .replace(/^[\s,.:;!?—–-]+/, '');
  return { question };
}

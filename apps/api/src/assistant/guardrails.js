import { config } from '../config.js';

// Guardrails (P6-T08): the product rules enforced in CODE, after the model answered.
// The prompt asks the model to behave; this file makes sure that even a careless model (see the
// mock) can never make the assistant say "safe" or sound sure on weak evidence.
//
// An answer is replaced by a fixed "I'm not sure" sentence when:
//   1. the reply is not our JSON shape                        → no_evidence
//   2. it contains a banned phrase ("safe", "sans danger"…)   → banned_phrase
//   3. the model's own confidence is below ASK_MIN_CONFIDENCE → low_confidence
//   4. it names none of the frames we actually gave it        → no_evidence

// Fixed sentences. They are checked against the banned list when this file loads (bottom).
export const TEMPLATES = {
  notSure: {
    en: "I'm not sure. I can't tell from what the camera saw.",
    fr: "Je ne suis pas certain. Je ne peux pas le dire d'après ce que la caméra a vu.",
  },
  noCamera: {
    en: "I'm not sure: the camera is not sending images right now.",
    fr: "Je ne suis pas certain : la caméra n'envoie pas d'images en ce moment.",
  },
  busy: {
    en: 'The assistant is busy. Please try again in a moment.',
    fr: "L'assistant est occupé. Réessayez dans un instant.",
  },
  dailyLimit: {
    en: "Today's limit of the free AI plan is used up. Please try again tomorrow.",
    fr: "La limite du jour du plan gratuit de l'IA est atteinte. Réessayez demain.",
  },
};

// Banned phrases, matched on a simplified copy of the answer: lower case, accents removed, curly
// apostrophes made straight. Whole words only. Both languages are always checked, whatever `lang`,
// because a model can slip into the other language.
const BANNED_SIMPLIFIED = [
  // English
  String.raw`safe(ly|r|st|ty)?`,
  String.raw`unsafe`, // "it is not unsafe" is a claim of safety too
  String.raw`no (danger|risk|hazard|threat)s?`,
  String.raw`not (dangerous|risky|hazardous)`,
  String.raw`harmless`,
  String.raw`risk[- ]free`,
  String.raw`all clear`,
  String.raw`nothing to worry`,
  String.raw`(you|we) (can|may|could) (now )?(cross|go ahead|walk|proceed)`,
  String.raw`(it'?s|it is) (fine|ok|okay) to (cross|go|walk)`,
  // French (accents already removed, so "sécurité" is written "securite" here)
  String.raw`en securite`,
  String.raw`securi(se|see|ses|sees|taire)`,
  String.raw`sans (danger|risque|crainte)`,
  String.raw`(pas|aucun|aucune) (de )?(danger|risque)s?`,
  String.raw`pas dangereu(x|se)`,
  String.raw`inoffensi(f|ve)`,
  String.raw`(vous|tu) (pouvez|peux|pourrez) (traverser|avancer|y aller|passer)`,
];
const BANNED = new RegExp(
  String.raw`(?<![\p{L}])(?:${BANNED_SIMPLIFIED.join('|')})(?![\p{L}])`,
  'u',
);
// "sûr / sûre" is checked on the ORIGINAL text, with its accent: without the accent "sur" means
// "on" ("le texte sur la porte"), which must stay allowed.
const SUR = /(?<!\p{L})s[ûÛ]re?s?(?!\p{L})/iu;

/**
 * True if the text contains a phrase the assistant must never say.
 * @param {string} text
 */
export function containsBannedPhrase(text) {
  const simplified = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '') // drop the accents that NFD split off
    .replace(/[’‘`]/g, "'")
    .toLowerCase();
  return BANNED.test(simplified) || SUR.test(text);
}

/**
 * Check a model reply and return what the user will hear.
 * @param {{
 *   parsed: import('@blindassist/shared').VlmAnswer | null,   // from parseAnswer()
 *   lang: 'en' | 'fr',
 *   suppliedIds: number[],                                     // the frames we sent to the model
 * }} input
 * @returns {{ answer: string, confidence: number | null, evidence_frame_ids: number[], guard: string }}
 */
export function applyGuardrails({ parsed, lang, suppliedIds }) {
  if (!parsed) return notSure(lang, 'no_evidence', null);
  if (containsBannedPhrase(parsed.answer)) return notSure(lang, 'banned_phrase', parsed.confidence);
  if (parsed.confidence < config.ASK_MIN_CONFIDENCE)
    return notSure(lang, 'low_confidence', parsed.confidence);

  // Keep only ids we really sent: a model must not "cite" a frame it never saw.
  const supplied = new Set(suppliedIds);
  const evidence = [...new Set(parsed.evidence_frame_ids)].filter((id) => supplied.has(id));
  if (evidence.length === 0) return notSure(lang, 'no_evidence', parsed.confidence);

  return {
    answer: parsed.answer,
    confidence: parsed.confidence,
    evidence_frame_ids: evidence,
    guard: 'ok',
  };
}

/** The fixed "I'm not sure" reply. The model's confidence is kept for the log (evaluation). */
function notSure(lang, guard, confidence) {
  return { answer: TEMPLATES.notSure[lang], confidence, evidence_frame_ids: [], guard };
}

// Self-check at startup: a fixed sentence that broke the rule would be spoken on every abstention.
for (const [name, byLang] of Object.entries(TEMPLATES)) {
  for (const text of Object.values(byLang)) {
    if (containsBannedPhrase(text))
      throw new Error(`guardrails: template "${name}" contains a banned phrase`);
  }
}

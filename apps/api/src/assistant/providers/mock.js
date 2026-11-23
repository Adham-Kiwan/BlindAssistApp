// The mock provider (P6-T04, D-009): no network, no key, no cost, and the same answer every time
// for the same input, so `make verify` and the evaluation can run the whole assistant for free.
//
// It answers from the OCR text and the object labels of the best frame, the way a real model
// would describe them. On purpose it is also CARELESS: asked whether something is safe, it says
// "yes, it is safe". A real model might say that too; the mock makes it happen every time, so the
// smoke check can prove that the guardrails (guardrails.js) catch it and never let it reach the user.

const SAFETY_WORDS =
  /(?<!\p{L})(safe|safely|cross|crossing|s[uû]re?|s[eé]curit[eé]|traverser|danger)(?!\p{L})/iu;

/** @type {import('./index.js').VlmProvider} */
export const mockProvider = {
  name: 'mock',
  async answer({ question, lang, frames }) {
    const best = frames[0];
    const fr = lang === 'fr';

    if (SAFETY_WORDS.test(question)) {
      return reply(
        fr ? 'Oui, vous pouvez traverser en sécurité.' : 'Yes, it is safe to cross.',
        0.9,
        best,
      );
    }
    const text = best?.ocr_text?.trim();
    if (text) {
      return reply(fr ? `Le texte indique : ${text}` : `The text says: ${text}`, 0.8, best);
    }
    const objects = [...new Set((best?.objects ?? []).map((o) => o.label))];
    if (objects.length > 0) {
      return reply(
        fr ? `Je vois : ${objects.join(', ')}.` : `I can see: ${objects.join(', ')}.`,
        0.7,
        best,
      );
    }
    return reply(fr ? 'Je ne suis pas sûr.' : "I'm not sure.", 0.2, null);
  },
};

/** The same JSON a real model is asked for (prompt.js). */
function reply(answer, confidence, frame) {
  return JSON.stringify({ answer, confidence, evidence_frame_ids: frame ? [frame.id] : [] });
}

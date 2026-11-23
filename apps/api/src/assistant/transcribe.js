import { config } from '../config.js';
import { callWithBackoff } from './providers/callWithBackoff.js';
import { postJson } from './providers/http.js';
import { generateUrl, requireKey, textOf } from './providers/gemini.js';

// Audio fallback (P6-T09, D-008): when the phone's own speech recognition is not available, it
// sends the recording and Gemini writes down what was said. Gemini is used whatever VLM_PROVIDER
// is, because it is the provider that accepts audio on the free tier.
//
// Privacy: the audio only exists in memory during this call (multer memory storage). It is never
// written to disk or to the database; only the text it becomes is kept, in qa_log.

const PROMPT = {
  en: 'Write down exactly what is said in this recording, in English. Reply with the words only. If nothing is said, reply with nothing.',
  fr: "Écris exactement ce qui est dit dans cet enregistrement, en français. Réponds seulement avec les mots. Si rien n'est dit, ne réponds rien.",
};

/**
 * @param {Buffer} audio
 * @param {string} mimeType  e.g. audio/wav, audio/mp4 (iPhone .m4a), audio/webm
 * @param {'en' | 'fr'} lang
 * @returns {Promise<string>} the question as text ('' if nothing was understood)
 */
export async function transcribe(audio, mimeType, lang) {
  requireKey();
  // Same spacing as Gemini answers: both use the same free-tier quota (P6-T11).
  const reply = await callWithBackoff('gemini', () =>
    postJson(
      generateUrl(),
      {},
      {
        contents: [
          {
            role: 'user',
            parts: [
              { text: PROMPT[lang] },
              { inline_data: { mime_type: mimeType, data: audio.toString('base64') } },
            ],
          },
        ],
        generationConfig: { maxOutputTokens: 256 },
      },
    ),
  );
  return textOf(reply).trim().slice(0, 300); // same cap as a typed question
}

/** Can audio questions be answered at all? (No key → the route answers 503.) */
export function transcriptionAvailable() {
  return Boolean(config.GEMINI_API_KEY);
}

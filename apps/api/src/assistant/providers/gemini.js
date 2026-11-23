import { config } from '../../config.js';
import { ProviderHttpError, postJson } from './http.js';

// Google Gemini (P6-T05, D-009), the default provider: free tier, sees images, answers in EN/FR.
// REST endpoint: POST {base}/v1beta/models/{model}:generateContent?key=...  (no SDK)
//
// The message is one "user" turn whose parts are: the question, then for each frame its label
// (text) followed by the JPEG (inline_data). responseMimeType + responseSchema ask Gemini to reply
// with JSON in exactly our shape.

/** @type {import('./index.js').VlmProvider} */
export const geminiProvider = {
  name: 'gemini',
  async answer({ system, question, frames }) {
    requireKey();
    const parts = [{ text: `Question: ${question}` }];
    for (const frame of frames) {
      parts.push({ text: frame.label });
      parts.push({ inline_data: { mime_type: 'image/jpeg', data: frame.jpegBase64 } });
    }
    const reply = await postJson(
      generateUrl(),
      {},
      {
        system_instruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_SCHEMA,
          // Room for the model's "thinking" tokens (they count against this) plus a short JSON answer.
          maxOutputTokens: 4096,
        },
      },
    );
    return textOf(reply);
  },
};

/** The generateContent URL for the configured model. Used by transcribe.js too. */
export function generateUrl() {
  return `${config.GEMINI_BASE_URL}/v1beta/models/${config.GEMINI_MODEL}:generateContent?key=${encodeURIComponent(config.GEMINI_API_KEY)}`;
}

/** Stop with a clear message when the key is missing (503, see routes/ask.js). */
export function requireKey() {
  if (!config.GEMINI_API_KEY) throw new ProviderHttpError(0, 'GEMINI_API_KEY is not set in .env');
}

/** The text of Gemini's first candidate; "" when it sent none (e.g. blocked by its own filter). */
export function textOf(reply) {
  return (reply.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('');
}

// Gemini's responseSchema uses an OpenAPI subset: no additionalProperties, types in capitals.
const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    answer: { type: 'STRING' },
    confidence: { type: 'NUMBER' },
    evidence_frame_ids: { type: 'ARRAY', items: { type: 'INTEGER' } },
  },
  required: ['answer', 'confidence', 'evidence_frame_ids'],
};

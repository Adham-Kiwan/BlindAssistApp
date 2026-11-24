// Talks to the assistant on the Mac: POST /api/ask (P7-T01, D-066). Plain fetch, no React Native
// import, so the Phase 7 smoke check can run this same file in Node against the real API.
// Every failure becomes an AskError with a `kind`; errorMessages.js turns the kind into a spoken
// sentence in the user's language.
import { z } from 'zod';

const API_PORT = 3000;
// A question takes 1–4 s with Gemini (D-063); retries on a busy AI can add ~10 s. After 25 s the
// user is better served by "no answer" than by silence.
const ASK_TIMEOUT_MS = 25000;

// A copy of the reply part the phone uses. The full schema is qaEntrySchema in
// packages/shared/src/assistant.js; mobile is outside the npm workspaces, so it cannot import it
// (D-066). Keep the two in step.
export const askReplySchema = z.object({
  id: z.number().int().positive(),
  question: z.string(),
  lang: z.enum(['en', 'fr']),
  answer: z.string().min(1),
  evidence_frame_ids: z.array(z.number().int().positive()),
  guard: z.enum([
    'ok',
    'abstained',
    'banned_phrase',
    'low_confidence',
    'no_evidence',
    'provider_busy',
    'daily_limit',
  ]),
});

/** @typedef {z.infer<typeof askReplySchema>} AskReply */

/**
 * Why a question got no answer. kind:
 *   offline          the Mac did not answer (wrong address, Wi-Fi off, server stopped)
 *   timeout          the Mac took longer than ASK_TIMEOUT_MS
 *   not_understood   the recording was sent but nothing was understood (422)
 *   no_audio_fallback recordings need GEMINI_API_KEY on the server (503)
 *   busy             the server refused because of too many requests (429)
 *   server           any other error from the server, or a reply in the wrong shape
 */
export class AskError extends Error {
  /** @param {string} kind  @param {string} detail  for the log, never spoken */
  constructor(kind, detail) {
    super(`${kind}: ${detail}`);
    this.kind = kind;
  }
}

/** Turn an HTTP status into a kind. */
export function kindForStatus(status) {
  if (status === 422) return 'not_understood';
  if (status === 503) return 'no_audio_fallback';
  if (status === 429) return 'busy';
  return 'server';
}

/**
 * @param {string} address  the Mac's address from Settings, like 192.168.1.20
 */
export function createAskClient(address) {
  const base = `http://${address}:${API_PORT}`;

  /** POST a body to /api/ask and check the reply. */
  async function post(body, headers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(`${base}/api/ask`, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
      });
    } catch (error) {
      // fetch only throws when no HTTP reply came back at all.
      if (controller.signal.aborted)
        throw new AskError('timeout', `no reply in ${ASK_TIMEOUT_MS} ms`);
      throw new AskError('offline', error.message);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new AskError(
        kindForStatus(response.status),
        `HTTP ${response.status} ${text.slice(0, 200)}`,
      );
    }
    const result = askReplySchema.safeParse(await response.json().catch(() => null));
    if (!result.success) throw new AskError('server', 'reply is not a valid answer');
    return result.data;
  }

  return {
    /**
     * Ask a question the phone has already turned into text.
     * @param {string} question  @param {'en'|'fr'} lang
     * @returns {Promise<AskReply>}
     */
    askText(question, lang) {
      return post(JSON.stringify({ question, lang }), { 'Content-Type': 'application/json' });
    },

    /**
     * Ask with a recording, when the phone could not do speech-to-text itself (D-066). The server
     * transcribes it with Gemini and forgets it. The recording is m4a from expo-audio.
     * @param {string} fileUri  file:// address of the recording  @param {'en'|'fr'} lang
     * @returns {Promise<AskReply>}
     */
    askAudio(fileUri, lang) {
      const form = new FormData();
      // React Native's FormData sends a file given as { uri, name, type }. No Content-Type header
      // here: fetch adds it with the multipart boundary.
      form.append('audio', { uri: fileUri, name: 'question.m4a', type: 'audio/m4a' });
      form.append('lang', lang);
      return post(form, {});
    },

    /** Address of a frame's small picture (GET /api/frames/:id/thumb), for the evidence image. */
    thumbUrl(frameId) {
      return `${base}/api/frames/${frameId}/thumb`;
    },

    /** The WebSocket address for live messages (alerts, P7-T09). */
    socketUrl() {
      return `ws://${address}:${API_PORT}/ws`;
    },
  };
}

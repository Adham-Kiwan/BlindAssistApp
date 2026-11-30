// Talks to the assistant on the Mac: POST /api/ask (P7-T01, D-066). Plain fetch, no React Native
// import, so the Phase 7 smoke check can run this same file in Node against the real API.
// Every failure becomes an AskError with a `kind`; spokenMessages.js turns the kind into a spoken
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
     * Has the server stored a frame from the phone since `since`? (GET /api/stream, P3-T03.) Used
     * before saying "Ready", so the first question has a picture to look at. Any problem → false.
     * @param {Date} since
     * @returns {Promise<boolean>}
     */
    async hasFrameSince(since) {
      try {
        const response = await fetch(`${base}/api/stream`);
        const status = await response.json();
        return (
          status.state === 'live' &&
          typeof status.last_frame_at === 'string' &&
          new Date(status.last_frame_at) >= since
        );
      } catch {
        return false;
      }
    },

    /**
     * Send the phone's own timings for one answered question (POST /api/qa/:id/timing, P9-T05).
     * Only for the evaluation: any problem is ignored, the user never hears about it.
     * @param {number} id  the reply's id  @param {{ to_reply_ms: number, to_speech_ms: number }} timing
     */
    async postTiming(id, timing) {
      try {
        await fetch(`${base}/api/qa/${id}/timing`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(timing),
        });
      } catch {
        // the Mac went away: the timing is simply missing from the results
      }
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

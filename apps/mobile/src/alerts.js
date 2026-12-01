// Listens for spoken warnings from the Mac (P7-T09, D-066): the hazard warnings of Phase 8 (D-075),
// and the test alert that POST /api/alerts/test sends. A plain WebSocket to /ws, the same socket the dashboard
// uses: every other message type (stream_status, frame_stored, qa_answered) is ignored here.
// No React Native import, so the Phase 7 smoke check runs this file in Node (it has WebSocket too).
import { z } from 'zod';

// Same waits as the dashboard and the sampler: 2 → 4 → 8 → 10 s between tries.
const FIRST_RETRY_MS = 2000;
const MAX_RETRY_MS = 10000;

// A copy of the alert message in packages/shared/src/events.js (mobile cannot import it, D-066).
export const alertMessageSchema = z.object({
  type: z.literal('alert'),
  at: z.string(),
  data: z.object({
    kind: z.enum(['test', 'closed_door', 'stairs', 'obstacle']),
    message_en: z.string().min(1).max(200),
    message_fr: z.string().min(1).max(200),
    frame_id: z.number().int().positive().nullable(),
  }),
});

/** @typedef {z.infer<typeof alertMessageSchema>['data']} Alert */

/**
 * Stay connected until close() is called; reconnect when the Mac or the Wi-Fi goes away.
 * @param {{ url: string, onAlert: (alert: Alert) => void }} options
 * @returns {{ close: () => void }}
 */
export function connectAlerts({ url, onAlert }) {
  let socket = null;
  let retryTimer = null;
  let retryMs = FIRST_RETRY_MS;
  let closed = false;

  function open() {
    socket = new WebSocket(url);
    socket.onopen = () => {
      retryMs = FIRST_RETRY_MS;
    };
    socket.onmessage = (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return; // not JSON: not for us
      }
      if (message?.type !== 'alert') return;
      // A malformed alert is dropped rather than spoken half-right.
      const result = alertMessageSchema.safeParse(message);
      if (result.success) onAlert(result.data.data);
      else console.warn('alert ignored: wrong shape');
    };
    socket.onclose = () => {
      if (closed) return;
      retryTimer = setTimeout(open, retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    };
    socket.onerror = () => {}; // 'close' follows and schedules the retry
  }

  open();
  return {
    close() {
      closed = true;
      clearTimeout(retryTimer);
      socket?.close();
    },
  };
}

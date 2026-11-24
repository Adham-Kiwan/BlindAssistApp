import { Router } from 'express';
import { alertSchema } from '@blindassist/shared';
import { containsBannedPhrase } from '../assistant/guardrails.js';
import { events } from '../events/bus.js';

// /api/alerts — warnings pushed to the phone over the WebSocket (P7-T09, D-066).
// Phase 8 will emit real alerts from the frame pipeline; for now one fixed test alert lets the
// phone's listener (apps/mobile/src/alerts.js) be checked end to end.
export const alertsRouter = Router();

/** Hedged wording, both languages: it says "may", never that anything is safe or certain. */
const TEST_ALERT = alertSchema.parse({
  kind: 'test',
  message_en: 'Test alert: there may be an obstacle ahead.',
  message_fr: 'Alerte de test : il y a peut-être un obstacle devant vous.',
  frame_id: null,
});

// Same rule as the assistant's answers (CLAUDE.md): checked once at startup, so a bad edit stops
// the API instead of reaching a user.
if (containsBannedPhrase(TEST_ALERT.message_en) || containsBannedPhrase(TEST_ALERT.message_fr)) {
  throw new Error('alerts.js: the test alert contains a banned phrase');
}

// POST /api/alerts/test → 202 { sent: Alert }. Every connected phone speaks it.
alertsRouter.post('/test', (_req, res) => {
  events.emit('alert', TEST_ALERT);
  res.status(202).json({ sent: TEST_ALERT });
});

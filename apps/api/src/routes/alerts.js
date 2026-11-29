import { Router } from 'express';
import { alertSchema, recentAlertsResponseSchema } from '@blindassist/shared';
import { recentAlerts, sendAlert } from '../alerts/recentAlerts.js';
import { containsBannedPhrase } from '../assistant/guardrails.js';

// /api/alerts — warnings pushed to the phone over the WebSocket (P7-T09, D-066).
// Real warnings come from the live stream (alerts/hazardAlerts.js, P8-T02); the fixed test alert
// lets the phone's listener (apps/mobile/src/alerts.js) be checked without a door.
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
  sendAlert(TEST_ALERT);
  res.status(202).json({ sent: TEST_ALERT });
});

// GET /api/alerts/recent → { alerts: [...] }, newest first, at most 20, kept in memory (P8-T02).
// The dashboard fills its Alerts panel with it, then adds each new `alert` socket message.
alertsRouter.get('/recent', (_req, res) => {
  res.json(recentAlertsResponseSchema.parse({ alerts: recentAlerts() }));
});

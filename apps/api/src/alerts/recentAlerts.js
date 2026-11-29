import { events } from '../events/bus.js';

// P8-T02: every warning goes through sendAlert(): it is pushed over the WebSocket (`alert`, spoken
// by the phone, listed by the dashboard) and kept in a short in-memory list, so a dashboard that
// is opened later can still show the last ones (GET /api/alerts/recent). Not stored in the DB.

const KEEP = 20;

/** @type {(import('@blindassist/shared').Alert & { at: string })[]} newest first */
const recent = [];

/** @param {import('@blindassist/shared').Alert} alert  already checked with alertSchema */
export function sendAlert(alert) {
  recent.unshift({ ...alert, at: new Date().toISOString() });
  if (recent.length > KEEP) recent.pop();
  events.emit('alert', alert);
}

/** Newest first, at most 20. */
export function recentAlerts() {
  return [...recent];
}

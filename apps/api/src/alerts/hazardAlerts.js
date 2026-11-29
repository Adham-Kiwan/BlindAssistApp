import { alertSchema } from '@blindassist/shared';
import { containsBannedPhrase } from '../assistant/guardrails.js';
import { config } from '../config.js';
import { sendAlert } from './recentAlerts.js';

// P8-T02 (D-075): decides when a hazard seen by the vision service becomes a spoken warning.
// Vision only says "this frame likely shows a closed door" (services/vision/app/hazards.py). This
// file adds the rules that stop the phone from talking too much:
//   1. confirmation: the same kind in at least 2 of the last 3 frames (one odd frame stays quiet);
//   2. cooldown: the same kind is not repeated within HAZARD_COOLDOWN_SECONDS;
//   3. global gap: at most one warning every GLOBAL_GAP_MS, whatever the kind;
//   4. only the live stream speaks (uploads through POST /api/frames never do), see sampler.js.
// A frame dropped as a duplicate (or byte-identical) shows the same scene as the last kept frame,
// so it counts as seeing that frame's hazards again: a phone held still in front of a door still
// confirms, even though vision only scored the first frame.

const WINDOW = 3; // frames remembered for the confirmation rule
const NEEDED = 2; // how many of them must show the kind
const GLOBAL_GAP_MS = 8000;

// Hedged on purpose: "may", never "there is", never anything about being safe (CLAUDE.md).
const MESSAGES = {
  closed_door: {
    en: 'There may be a closed door ahead.',
    fr: 'Il y a peut-être une porte fermée devant vous.',
  },
  stairs: {
    en: 'There may be stairs ahead.',
    fr: 'Il y a peut-être un escalier devant vous.',
  },
  obstacle: {
    en: 'There may be an obstacle ahead.',
    fr: 'Il y a peut-être un obstacle devant vous.',
  },
};

// Same rule as the assistant's answers: checked once when the file loads, so a bad edit stops the
// API at startup instead of reaching a user.
for (const [kind, text] of Object.entries(MESSAGES)) {
  if (containsBannedPhrase(text.en) || containsBannedPhrase(text.fr)) {
    throw new Error(`hazardAlerts.js: the ${kind} message contains a banned phrase`);
  }
}

/**
 * Everything this file remembers, in memory only (nothing about hazards is stored in the DB).
 * Reset when a new stream session starts.
 */
const state = {
  sessionId: /** @type {number | null} */ (null),
  /** likely kinds of the last WINDOW frames, oldest first, e.g. [['closed_door'], [], ['closed_door']] */
  window: /** @type {string[][]} */ ([]),
  /** the last kept frame: its id and its likely hazards (what a duplicate repeats) */
  lastKept: /** @type {{ frameId: number, likely: { kind: string, score: number }[] } | null} */ (
    null
  ),
  /** when each kind was last spoken (ms) */
  lastSpokenAt: /** @type {Record<string, number>} */ ({}),
  lastAnyAt: 0,
};

/** A new stream session = a new walk: forget the previous one. */
function startSessionIfNew(sessionId) {
  if (state.sessionId === sessionId) return;
  state.sessionId = sessionId;
  state.window = [];
  state.lastKept = null;
  state.lastSpokenAt = {};
  state.lastAnyAt = 0;
}

/**
 * A stream frame was stored: remember its hazards and maybe warn.
 * @param {{ sessionId: number, frameId: number,
 *   hazards: import('@blindassist/shared').Hazard[] | null, now?: number }} input
 */
export function noteKeptFrame({ sessionId, frameId, hazards, now = Date.now() }) {
  startSessionIfNew(sessionId);
  const likely = (hazards ?? [])
    .filter((h) => h.likely)
    .map((h) => ({ kind: h.kind, score: h.score }));
  state.lastKept = { frameId, likely };
  decide(likely, frameId, now);
}

/**
 * A stream frame was dropped as a duplicate (or had the same bytes): same scene as the last kept
 * frame, so it repeats that frame's hazards.
 * @param {{ sessionId: number, now?: number }} input
 */
export function noteRepeatedFrame({ sessionId, now = Date.now() }) {
  startSessionIfNew(sessionId);
  if (!state.lastKept) return; // nothing seen yet in this session
  decide(state.lastKept.likely, state.lastKept.frameId, now);
}

/**
 * Add this frame to the window and send at most one warning.
 * @param {{ kind: string, score: number }[]} likely
 * @param {number} frameId
 * @param {number} now
 */
function decide(likely, frameId, now) {
  state.window.push(likely.map((h) => h.kind));
  if (state.window.length > WINDOW) state.window.shift();

  if (!config.HAZARD_ALERTS) return; // switched off in .env: scores are still computed
  if (now - state.lastAnyAt < GLOBAL_GAP_MS) return;

  const cooldownMs = config.HAZARD_COOLDOWN_SECONDS * 1000;
  const candidates = likely
    .filter((h) => state.window.filter((kinds) => kinds.includes(h.kind)).length >= NEEDED)
    .filter((h) => now - (state.lastSpokenAt[h.kind] ?? -Infinity) >= cooldownMs)
    .sort((a, b) => b.score - a.score); // the most certain kind first

  const best = candidates[0];
  if (!best) return;

  state.lastSpokenAt[best.kind] = now;
  state.lastAnyAt = now;
  sendAlert(
    alertSchema.parse({
      kind: best.kind,
      message_en: MESSAGES[best.kind].en,
      message_fr: MESSAGES[best.kind].fr,
      frame_id: frameId,
    }),
  );
}

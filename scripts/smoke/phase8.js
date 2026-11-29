// Phase 8 smoke check (the P8 final test, D-074), run on the host against the running containers:
//   node scripts/smoke/phase8.js [section ...]
//   sections: stream, recent, dashboard, upload, off   (default: all, in this order; `off` recreates
//   the API, which empties the in-memory list, so it runs last)
//
// - stream:    host ffmpeg plays the phone with the hazard photos (services/vision/fixtures/hazards):
//              4 empty hallways → no warning; then 3 closed doors + 2 stairs → exactly one
//              `closed_door` and one `stairs` warning (confirmation + cooldown + gap, D-075), hedged
//              wording, no banned phrase, frame_id of a stored frame
// - recent:    GET /api/alerts/recent: schema-valid, newest first, has the stream's warnings; the
//              test alert lands on top
// - upload:    the same door photo uploaded through POST /api/frames never speaks (stream only)
// - off:       API recreated with HAZARD_ALERTS=false → the door stream stays quiet; then restored
// - dashboard: the Warnings panel in a headless browser lists the warnings
//
// Needs the API on the mock provider, the stream offline, ffmpeg on the Mac. Deletes the sessions
// it creates. Exit code 0 = pass. Takes about 3 minutes.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { recentAlertsResponseSchema } from '@blindassist/shared';
import { findBrowser, openPage } from './browser.js';
import {
  API,
  FIXTURES_DIR,
  openEvents,
  rtspUrl,
  sleep,
  slideshowInput,
  startPublisher,
  stopPublisher,
  waitStatus,
} from './streamHelpers.js';

const run = promisify(execFile);
const WEB = process.env.WEB_URL ?? 'http://localhost:5173';

// guardrails.js reads config.js, which needs DATABASE_URL to exist (it is never used here).
process.env.DATABASE_URL ??= 'postgres://unused';
const { containsBannedPhrase } = await import('../../apps/api/src/assistant/guardrails.js');

let failed = false;
function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

const HALLWAYS = ['hallway_1', 'hallway_2', 'hallway_3', 'hallway_4'].map((n) => `hazards/${n}`);
const DOORS_THEN_STAIRS = ['door_1', 'door_2', 'door_3', 'stairs_2', 'stairs_3'].map(
  (n) => `hazards/${n}`,
);
const createdSessions = new Set();

const settled = (s) =>
  s.counts.received - s.counts.dropped_busy ===
  s.counts.stored + s.counts.dropped + s.counts.already_stored + s.counts.errors;

/**
 * Publish a slideshow of hazard photos (12 s grey, then 5 s per photo) and return the alerts that
 * arrived on /ws while it played, plus the stream session id.
 * @param {string[]} photos  fixture names under services/vision/fixtures without `.jpg`
 */
async function streamPhotos(photos) {
  await waitStatus((s) => s.state === 'offline', 20);
  const events = openEvents();
  await events.opened;
  const publisher = startPublisher(rtspUrl('live'), slideshowInput(photos));
  let sessionId = null;
  try {
    const live = await waitStatus((s) => s.state === 'live' && s.session_id !== null, 40);
    sessionId = live.session_id;
    if (sessionId !== null) createdSessions.add(sessionId);
    await Promise.race([publisher.done, sleep(12000 + photos.length * 5000 + 5000)]);
  } finally {
    await stopPublisher(publisher);
  }
  await waitStatus((s) => s.state === 'offline' && settled(s), 20);
  await sleep(500); // the last alert, if any, is emitted right after the last ingest
  events.socket.close();
  const alerts = events.messages.filter((m) => m.type === 'alert').map((m) => m.data);
  return { alerts, sessionId, invalid: events.invalid.length };
}

/** Hedged EN/FR wording, never "safe". */
function checkWording(alert) {
  check(
    /\bmay\b/.test(alert.message_en) && /peut-être/.test(alert.message_fr),
    `${alert.kind}: hedged wording ("${alert.message_en}" / "${alert.message_fr}")`,
  );
  check(
    !containsBannedPhrase(alert.message_en) && !containsBannedPhrase(alert.message_fr),
    `${alert.kind}: no banned phrase`,
  );
}

// ---------------------------------------------------------------- stream

async function sectionStream() {
  console.log('== stream (hazard photos through the real sampler) ==');
  const quiet = await streamPhotos(HALLWAYS);
  check(quiet.sessionId !== null, `hallway stream opened a session (${quiet.sessionId})`);
  check(quiet.invalid === 0, 'every /ws message is schema-valid');
  check(
    quiet.alerts.length === 0,
    `4 empty hallways → no warning (${quiet.alerts.map((a) => a.kind).join(', ') || 'none'})`,
  );

  const loud = await streamPhotos(DOORS_THEN_STAIRS);
  const kinds = loud.alerts.map((a) => a.kind);
  check(loud.sessionId !== null, `door/stairs stream opened a session (${loud.sessionId})`);
  check(
    kinds.filter((k) => k === 'closed_door').length === 1,
    `3 closed doors (15 s) → exactly one closed_door warning (got: ${kinds.join(', ') || 'none'})`,
  );
  check(
    kinds.filter((k) => k === 'stairs').length === 1,
    `2 stairs (10 s) → exactly one stairs warning (got: ${kinds.join(', ') || 'none'})`,
  );
  check(!kinds.includes('obstacle'), 'no obstacle warning on doors or stairs');
  const door = loud.alerts.find((a) => a.kind === 'closed_door');
  if (door) {
    checkWording(door);
    const frame = await fetch(`${API}/api/frames/${door.frame_id}`);
    const body = frame.ok ? await frame.json() : null;
    check(
      frame.ok && body.session_id === loud.sessionId,
      `closed_door frame_id ${door.frame_id} is a stored frame of the stream session`,
    );
  }
  const stairs = loud.alerts.find((a) => a.kind === 'stairs');
  if (stairs) checkWording(stairs);
}

// ---------------------------------------------------------------- recent

async function sectionRecent() {
  console.log('== recent (GET /api/alerts/recent) ==');
  const first = recentAlertsResponseSchema.safeParse(
    await (await fetch(`${API}/api/alerts/recent`)).json(),
  );
  check(first.success, 'GET /api/alerts/recent is schema-valid');
  if (!first.success) return;
  const times = first.data.alerts.map((a) => Date.parse(a.at));
  check(
    times.every((t, i) => i === 0 || times[i - 1] >= t),
    `newest first (${first.data.alerts.length} entries)`,
  );
  check(
    first.data.alerts.some((a) => a.kind === 'closed_door'),
    'the list has the closed_door warning from the stream (run the stream section first)',
  );

  const sent = await fetch(`${API}/api/alerts/test`, { method: 'POST' });
  check(sent.status === 202, `POST /api/alerts/test → 202 (${sent.status})`);
  const after = recentAlertsResponseSchema.parse(
    await (await fetch(`${API}/api/alerts/recent`)).json(),
  );
  check(after.alerts[0]?.kind === 'test', 'the test alert is now on top');
  check(after.alerts.length <= 20, `at most 20 kept (${after.alerts.length})`);
}

// ---------------------------------------------------------------- upload

async function sectionUpload() {
  console.log('== upload (POST /api/frames never speaks) ==');
  const session = await (
    await fetch(`${API}/api/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'smoke-P8', source: 'smoke' }),
    })
  ).json();
  createdSessions.add(session.id);
  const events = openEvents();
  await events.opened;
  for (const [i, name] of ['door_1', 'door_2', 'door_3'].entries()) {
    const form = new FormData();
    const bytes = await readFile(`${FIXTURES_DIR}hazards/${name}.jpg`);
    form.append('image', new Blob([bytes], { type: 'image/jpeg' }), `${name}.jpg`);
    form.append('session_id', String(session.id));
    form.append('captured_at', new Date(Date.now() - (3 - i) * 1000).toISOString());
    const reply = await (await fetch(`${API}/api/frames`, { method: 'POST', body: form })).json();
    check(['stored', 'already_stored'].includes(reply.status), `upload ${name} → ${reply.status}`);
  }
  await sleep(2000);
  events.socket.close();
  const alerts = events.messages.filter((m) => m.type === 'alert');
  check(alerts.length === 0, `3 uploaded doors → no warning (${alerts.length})`);
}

// ---------------------------------------------------------------- off

async function recreateApi(extraEnv) {
  await run('docker', ['compose', 'up', '-d', '--no-deps', '--wait', 'api'], {
    env: { ...process.env, ...extraEnv },
  });
}

async function sectionOff() {
  console.log('== off (HAZARD_ALERTS=false) ==');
  await recreateApi({ HAZARD_ALERTS: 'false' });
  try {
    const off = await streamPhotos(DOORS_THEN_STAIRS.slice(0, 3));
    check(off.sessionId !== null, `door stream opened a session (${off.sessionId})`);
    check(off.alerts.length === 0, `HAZARD_ALERTS=false → doors stay quiet (${off.alerts.length})`);
  } finally {
    await recreateApi({}); // back to the .env values
  }
  // The API's own config file, loaded on the Mac with a wrong value: Zod must refuse it.
  const config = new URL('../../apps/api/src/config.js', import.meta.url).href;
  const bad = await run(
    process.execPath,
    ['-e', `await import('${config}')`, '--input-type=module'],
    {
      env: { ...process.env, HAZARD_ALERTS: 'yes', DATABASE_URL: 'postgres://unused' },
    },
  ).then(
    () => 0,
    (error) => error.code ?? 1,
  );
  check(bad !== 0, 'HAZARD_ALERTS=yes is refused at startup (strict true/false)');
}

// ---------------------------------------------------------------- dashboard

async function sectionDashboard() {
  console.log('== dashboard (Warnings panel, headless browser) ==');
  const browser = findBrowser();
  if (!browser) {
    check(false, 'a Chromium browser is installed (Brave or Chrome)');
    return;
  }
  const page = await openPage(browser, WEB);
  try {
    const panel = `document.querySelector('section[aria-label="Warnings"]')`;
    const shown = await page.waitFor(`Boolean(${panel}?.querySelector('li'))`, 15);
    check(shown, 'the Warnings panel lists warnings');
    const text = await page.evaluate(`${panel}?.innerText ?? ''`);
    check(/Closed door/.test(text), 'it shows the closed_door warning by name');
    check(/There may be/.test(text), 'it shows the English sentence');

    // A new alert arrives over the socket → the list reloads with it on top, highlighted.
    await fetch(`${API}/api/alerts/test`, { method: 'POST' });
    const flashed = await page.waitFor(
      `${panel}?.querySelector('li.alert-new')?.innerText.includes('Test') ?? false`,
      10,
    );
    check(flashed, 'a new alert appears on top, highlighted, without reloading the page');
  } finally {
    await page.close();
  }
}

// ---------------------------------------------------------------- main

const SECTIONS = {
  stream: sectionStream,
  recent: sectionRecent,
  dashboard: sectionDashboard,
  upload: sectionUpload,
  off: sectionOff,
};

const wanted = process.argv.slice(2);
try {
  for (const name of wanted.length ? wanted : Object.keys(SECTIONS)) {
    if (!SECTIONS[name]) throw new Error(`unknown section ${name}`);
    await SECTIONS[name]();
  }
} finally {
  for (const id of createdSessions) {
    await fetch(`${API}/api/sessions/${id}`, { method: 'DELETE' }).catch(() => {});
  }
}
console.log(failed ? '\nFAILED' : '\nall phase 8 checks passed');
process.exit(failed ? 1 : 0);

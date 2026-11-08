// The Settings tab's checks (P5-T07, D-059), called from phase5.js with its helpers.
// WARNING: the delete-all checks erase EVERY session and frame in the dev database.
import { clickTab, rowIds, searchFor, setFieldIn } from './phase5-search.js';
import {
  API,
  offlineAndSettled,
  postSettings,
  rtspUrl,
  slideshowInput,
  startPublisher,
  stopPublisher,
  streamStatus,
  waitStatus,
} from './streamHelpers.js';

const MINUTE = 60 * 1000;
const SETTINGS = `document.querySelector('section[aria-label="Settings"]')`;
const part = (name) => `${SETTINGS}?.querySelector('[data-setting="${name}"]')`;
const statusText = (name) => `(${part(name)}?.querySelector('[role="status"]')?.innerText ?? '')`;
const alertText = (name) => `(${part(name)}?.querySelector('[role="alert"]')?.innerText ?? '')`;
const ECO_BOX = `${part('eco')}?.querySelector('input[name="eco"]')`;
const ECO_STATE = `(${part('eco')}?.querySelector('[data-eco-state]')?.innerText ?? '')`;
const MINUTES_FIELD = `${part('retention')}?.querySelector('input[name="retention_minutes"]')`;
const SAVE = `${part('retention')}?.querySelector('.setting-save')`;
const STREAM_FIXTURES = ['bus', 'flower', 'sharp_text_en', 'china', 'sharp_text_fr'];

const getRetention = async () => (await fetch(`${API}/api/retention`)).json();
const getSessions = async () => (await fetch(`${API}/api/sessions`)).json();
const frameStatus = async (id) => (await fetch(`${API}/api/frames/${id}`)).status;
const press = (page, target) => page.evaluate(`${target}.click()`);

function postRetention(body) {
  return fetch(`${API}/api/retention/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Type a value into the minutes field and press Save, without waiting for a reply. */
async function saveMinutes(page, value) {
  await setFieldIn(page, part('retention'), 'retention_minutes', value);
  await press(page, SAVE);
}

async function checkRetentionMistakes(page, check) {
  await page.evaluate(`(() => {
    window.__realFetch = window.fetch;
    window.__retentionCalls = 0;
    window.fetch = (url, options) => {
      if (String(url).includes('/api/retention/settings')) window.__retentionCalls += 1;
      return window.__realFetch(url, options);
    };
  })()`);
  try {
    for (const value of ['', '0', '1.5', '1441']) {
      await saveMinutes(page, value);
      check(
        await page.waitFor(`${alertText('retention')}.includes('whole number')`, 3),
        `minutes "${value}" shows a plain message`,
      );
    }
    check((await page.evaluate('window.__retentionCalls')) === 0, 'no mistake sent a request');
  } finally {
    await page.evaluate('window.fetch = window.__realFetch');
  }
  for (const body of [{}, { retention_minutes: 0 }, { retention_minutes: 1.5 }, { minutes: 5 }]) {
    const { status } = await postRetention(body);
    check(status === 400, `API refuses ${JSON.stringify(body)} (${status})`);
  }
}

async function checkRetention(page, { check, createSmokeSession, deleteSession, uploadFixture }) {
  const original = (await getRetention()).retention_minutes;
  const sessionId = await createSmokeSession('phase5 retention');
  try {
    // A long limit first, so the timer cannot delete the backdated frame before the page acts.
    await postRetention({ retention_minutes: 120 });
    const oldFrame = await uploadFixture(sessionId, 'bus', new Date(Date.now() - 40 * MINUTE));
    const newFrame = await uploadFixture(sessionId, 'flower', new Date(Date.now() - 5 * MINUTE));
    if (oldFrame === null || newFrame === null) return;

    check(await page.waitFor(`${MINUTES_FIELD}?.value === '120'`, 12), 'the field shows the limit');
    await checkRetentionMistakes(page, check);

    await saveMinutes(page, '20');
    check(
      await page.waitFor(`${statusText('retention')}.includes('Saved.')`, 5),
      'the page confirms the save',
    );
    check((await getRetention()).retention_minutes === 20, 'GET /api/retention has the new limit');
    // Straight after the reply, so only a run started by the change can have removed it.
    check((await frameStatus(oldFrame)) === 404, 'the frame past the new limit is gone at once');
    check((await frameStatus(newFrame)) === 200, 'the frame inside the new limit is kept');
    check(
      await page.waitFor(`${MINUTES_FIELD}?.value === '20'`, 3),
      'the field shows the saved limit',
    );
  } finally {
    await postRetention({ retention_minutes: original });
    await deleteSession(sessionId);
  }
}

async function checkEcoOffline(page, check) {
  try {
    await postSettings({ eco: true });
    check(
      await page.waitFor(`${ECO_BOX}?.checked === true && ${ECO_STATE} === 'on'`, 3),
      'the box follows a change made elsewhere (socket)',
    );
    await press(page, ECO_BOX);
    check(
      (await waitStatus((status) => status.eco === false, 3)).eco === false,
      'unticking the box turns eco off in the API',
    );
    check(await page.waitFor(`${ECO_STATE} === 'off'`, 3), 'the page shows eco off');
    await press(page, ECO_BOX);
    const on = await waitStatus((status) => status.eco === true, 3);
    check(on.eco === true && on.fps === 0.33, `ticking the box asks for 0.33 fps (${on.fps})`);
  } finally {
    await postSettings({ eco: false });
    await page.waitFor(`${ECO_STATE} === 'off'`, 3);
  }
}

/** Wait for a test stream to be live on the page. Returns its session id, or null. */
async function startStream(page, check, headerHas) {
  const publisher = startPublisher(rtspUrl('live'), slideshowInput(STREAM_FIXTURES));
  check(await page.waitFor(headerHas('Stream: live'), 40), 'the test stream is live on the page');
  const live = await waitStatus((status) => status.session_id !== null, 20);
  return { publisher, sessionId: live.session_id };
}

/** Stop the stream and wait until the sampler has handled its last frame. */
async function endStream(publisher) {
  await stopPublisher(publisher);
  await waitStatus(offlineAndSettled, 20);
}

async function checkEcoLive(page, { check, deleteSession, metric, headerHas }) {
  const { publisher, sessionId } = await startStream(page, check, headerHas);
  try {
    await press(page, ECO_BOX);
    const eco = await waitStatus((status) => status.eco === true && status.state === 'live', 15);
    check(eco.session_id === sessionId, `eco keeps the session (${sessionId}, ${eco.session_id})`);
    check(
      await page.waitFor(`${metric('fps')}.includes('requested 0.33')`, 20),
      'the status panel shows the requested 0.33 fps',
    );
    await press(page, ECO_BOX);
    check(
      (await waitStatus((status) => status.eco === false, 5)).eco === false,
      'eco goes off again while streaming',
    );
  } finally {
    await postSettings({ eco: false });
    await endStream(publisher);
    await deleteSession(sessionId);
  }
}

/**
 * Recreate the API with `extraEnv`. `docker compose restart` would keep the old environment.
 * The Compose file takes ECO_MODE from the shell first, then from .env.
 */
const recreateApi = (run, extraEnv) =>
  run('docker', ['compose', 'up', '-d', '--no-deps', '--wait', 'api'], {
    env: { ...process.env, ...extraEnv },
  });

// Relies on checkReconnect having installed the window.__holdSocket switch (HOLD_SOCKET in phase5.js).
async function checkEnvAndRestart(page, { check, headerHas, run }) {
  const fromEnv = Number(process.env.RETENTION_MINUTES ?? 60);
  const ecoFromEnv = process.env.ECO_MODE === 'true';
  await postRetention({ retention_minutes: fromEnv === 77 ? 78 : 77 });
  await page.evaluate('window.__holdSocket = true');
  try {
    await recreateApi(run, { ECO_MODE: 'true' });
    check(
      await page.waitFor(
        `${ECO_BOX}?.disabled === true && ${ECO_STATE} === '—' && ${MINUTES_FIELD}?.disabled === true`,
        20,
      ),
      'the controls are off and show — while the socket is down',
    );
    await page.evaluate('window.__holdSocket = false');
    check(await page.waitFor(headerHas('Socket: connected'), 40), 'socket returns after recreate');

    const status = await streamStatus();
    check(
      status.eco === true && status.fps === 0.33,
      `ECO_MODE=true starts in eco (${status.fps})`,
    );
    check(await page.waitFor(`${ECO_BOX}?.checked === true`, 5), 'the page shows ECO_MODE=true');
    const { retention_minutes: after } = await getRetention();
    check(after === fromEnv, `an API restart returns the limit to .env (${after})`);
  } finally {
    await page.evaluate('window.__holdSocket = false');
    await recreateApi(run, {});
    await page.waitFor(headerHas('Socket: connected'), 40);
  }
  const back = await streamStatus();
  check(back.eco === ecoFromEnv, `ECO_MODE from .env is read correctly (eco ${back.eco})`);
}

async function checkDeleteAll(
  page,
  { check, createSmokeSession, uploadFixture, metric, framesInDatabase },
) {
  const sessionId = await createSmokeSession('phase5 delete all');
  const frameId = await uploadFixture(sessionId, 'bus');
  if (frameId === null) return;

  await clickTab(page, 'Search');
  await page.waitFor(`!!document.querySelector('section[aria-label="Search"]')`, 3);
  await searchFor(page, { mode: 'time', session: sessionId });
  check((await rowIds(page)).includes(frameId), 'a search row is on the page before the delete');

  await clickTab(page, 'Settings');
  await page.waitFor(`!!${part('delete')}?.querySelector('.delete-all')`, 3);
  await press(page, `${part('delete')}.querySelector('.delete-all')`);
  check(
    await page.waitFor(`!!${part('delete')}.querySelector('.delete-confirm')`, 3),
    'the first press only asks for confirmation',
  );
  check((await frameStatus(frameId)) === 200, 'nothing was deleted by the first press');
  await press(page, `${part('delete')}.querySelector('.delete-cancel')`);
  check(
    await page.waitFor(`!!${part('delete')}.querySelector('.delete-all')`, 3),
    'Cancel goes back to the first button',
  );
  check((await frameStatus(frameId)) === 200, 'Cancel deleted nothing');

  const sessionsBefore = (await getSessions()).length;
  const framesBefore = await framesInDatabase();
  await press(page, `${part('delete')}.querySelector('.delete-all')`);
  await page.waitFor(`!!${part('delete')}.querySelector('.delete-confirm')`, 3);
  await press(page, `${part('delete')}.querySelector('.delete-confirm')`);
  const expected = `Deleted ${sessionsBefore} session(s) and ${framesBefore} frame(s).`;
  check(
    await page.waitFor(`${statusText('delete')}.includes(${JSON.stringify(expected)})`, 10),
    `the page reports the counts (${expected})`,
  );
  check(
    !(await page.evaluate(statusText('delete'))).includes('still live'),
    'no live note when offline',
  );
  check((await getSessions()).length === 0, 'the API has no sessions left');
  check((await frameStatus(frameId)) === 404, 'the frame is gone');
  // Well under the panel's 10 s timer, so only the reload after the delete can have done it.
  check(await page.waitFor(`${metric('frames')} === '0'`, 3), 'frames stored shows 0 at once');

  await clickTab(page, 'Search');
  await page.waitFor(`!!document.querySelector('section[aria-label="Search"]')`, 3);
  check((await rowIds(page)).length === 0, 'the Search tab no longer shows the erased rows');
  await clickTab(page, 'Timeline');
  check(
    await page.waitFor(
      `!!document.querySelector('section[aria-label="Timeline"]') &&
       document.querySelectorAll('section[aria-label="Timeline"] [data-frame-id]').length === 0`,
      5,
    ),
    'the timeline is empty',
  );
}

async function checkDeleteWhileLive(page, { check, headerHas }) {
  await clickTab(page, 'Settings');
  await page.waitFor(`!!${part('delete')}?.querySelector('.delete-all')`, 3);
  const { publisher, sessionId } = await startStream(page, check, headerHas);
  try {
    await press(page, `${part('delete')}.querySelector('.delete-all')`);
    await page.waitFor(`!!${part('delete')}.querySelector('.delete-confirm')`, 3);
    await press(page, `${part('delete')}.querySelector('.delete-confirm')`);
    check(
      await page.waitFor(`${statusText('delete')}.includes('still live')`, 10),
      'a delete during a stream says new frames are still being saved',
    );
    const next = await waitStatus(
      (status) => status.session_id !== null && status.session_id !== sessionId,
      30,
    );
    check(
      next.session_id !== sessionId && next.session_id !== null,
      `the stream carries on in a new session (${sessionId} → ${next.session_id})`,
    );
  } finally {
    await endStream(publisher);
    await fetch(`${API}/api/data`, { method: 'DELETE' }); // the frames saved after the delete
  }
  check((await getSessions()).length === 0, 'nothing is left after the stream ends');
}

/**
 * @param {Awaited<ReturnType<typeof import('./browser.js').openPage>>} page
 * @param {{ check: Function, createSmokeSession: Function, deleteSession: Function,
 *   uploadFixture: Function, metric: Function, headerHas: Function, framesInDatabase: Function,
 *   run: Function }} helpers
 */
export async function checkSettings(page, helpers) {
  await clickTab(page, 'Settings');
  const shown = await page.waitFor(`!!${MINUTES_FIELD} && !!${ECO_BOX}`, 5);
  helpers.check(shown, 'the Settings tab shows its controls');
  if (!shown) return;
  await checkRetention(page, helpers);
  await checkEcoOffline(page, helpers.check);
  await checkEcoLive(page, helpers);
  await checkEnvAndRestart(page, helpers);
  await checkDeleteAll(page, helpers);
  await checkDeleteWhileLive(page, helpers);
  await clickTab(page, 'Timeline');
}

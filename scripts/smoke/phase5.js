// Phase 5 smoke check: the dashboard, first through its proxy, then in a real headless browser.
// Exit code: 0 = all passed, 1 = something failed, 3 = no browser installed (verify shows a SKIP).
// It publishes short test streams, deletes the sessions it made, and restarts the API container twice.
// WEB_URL points it at another dashboard (used to prove that a broken proxy makes it fail).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  providerStatusSchema,
  sessionSchema,
  streamStatusSchema,
  wsMessageSchema,
} from '@blindassist/shared';
import { findBrowser, openPage } from './browser.js';
import {
  API,
  offlineAndSettled,
  rtspUrl,
  sleep,
  slideshowInput,
  startPublisher,
  stopPublisher,
  streamStatus,
  waitStatus,
} from './streamHelpers.js';

const WEB = process.env.WEB_URL ?? 'http://localhost:5173';
const SCREENSHOT = process.env.SMOKE_SCREENSHOT; // optional path: save a picture of the page
const run = promisify(execFile);

let failed = false;
function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

/** Fetch through the dashboard's address. Returns null when nothing answers. */
async function web(path) {
  try {
    return await fetch(`${WEB}${path}`);
  } catch {
    return null;
  }
}

/** Open /ws through the proxy and return the first message, or null after 5 s. */
function firstSocketMessage() {
  return new Promise((resolve) => {
    const socket = new WebSocket(`${WEB.replace(/^http/, 'ws')}/ws`);
    const timer = setTimeout(() => finish(null), 5000);
    function finish(value) {
      clearTimeout(timer);
      socket.close();
      resolve(value);
    }
    socket.onmessage = (event) => finish(event.data);
    socket.onerror = () => finish(null);
  });
}

/** The checks that need no browser. Returns true when the proxy works. */
async function checkProxy() {
  console.log('== Dashboard through its proxy ==');
  const page = await web('/');
  const html = page ? await page.text() : '';
  check(page?.status === 200 && html.includes('id="root"'), 'the page is served');

  const stream = await web('/api/stream');
  let streamOk = false;
  try {
    streamStatusSchema.parse(await stream.json());
    streamOk = true;
  } catch {
    // reported by the check below
  }
  check(streamOk, '/api/stream through the proxy matches the shared schema');

  const provider = await web('/api/provider');
  const providerBody = await provider?.json().catch(() => null);
  check(
    providerStatusSchema.safeParse(providerBody).success,
    `/api/provider through the proxy matches the shared schema (${JSON.stringify(providerBody)})`,
  );

  // The API's own JSON error shows the request reached Express and not Vite's HTML fallback.
  const missing = await web('/api/frames/999999999');
  const missingBody = await missing?.json().catch(() => null);
  check(
    missing?.status === 404 && missingBody?.error === 'frame not found',
    'an unknown frame gets the API JSON 404',
  );

  const text = await firstSocketMessage();
  const first = text ? wsMessageSchema.safeParse(JSON.parse(text)) : null;
  check(first?.success && first.data.type === 'stream_status', '/ws gives stream_status first');

  // The Server header shows MediaMTX answered, and not Vite's HTML fallback. The body is no real
  // offer, so MediaMTX refuses it; only who answered matters here.
  const whep = await fetch(`${WEB}/live/whep`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/sdp' },
    body: 'not an offer',
  }).catch(() => null);
  check(whep?.headers.get('server') === 'mediamtx', '/live/whep through the proxy gets MediaMTX');
  return !failed;
}

/** Does the page header currently contain this text? (as a browser expression) */
const headerHas = (text) =>
  `document.querySelector('header').innerText.includes(${JSON.stringify(text)})`;

/** Is there a panel with this title on the page? (as a browser expression) */
const panelShown = (title) =>
  `!!document.querySelector('section[aria-label=${JSON.stringify(title)}]')`;

async function checkTabs(page) {
  const titles = ['Timeline', 'Search', 'Settings'];
  for (const title of titles) {
    await page.evaluate(
      `[...document.querySelectorAll('nav button')].find((b) => b.innerText === ${JSON.stringify(title)}).click()`,
    );
    const shown = await page.waitFor(panelShown(title), 3);
    let othersGone = true;
    for (const other of titles.filter((name) => name !== title)) {
      if (await page.evaluate(panelShown(other))) othersGone = false;
    }
    check(shown && othersGone, `tab ${title} shows only its panel`);
    check(await page.evaluate(panelShown('Live video')), `Live video stays while ${title} is open`);
  }
  await page.evaluate(`[...document.querySelectorAll('nav button')][0].click()`);
}

async function checkClient(page) {
  // Calls the real client module inside the page. Fake schemas keep each test about one thing.
  const load = `const { apiGet } = await import('/src/api/client.js');`;
  const anySchema = `{ parse: (value) => value }`;
  const notFound = await page.evaluate(`(async () => { ${load}
    try { await apiGet('/api/frames/999999999', ${anySchema}); return null; }
    catch (e) { return { name: e.name, status: e.status, message: e.message }; } })()`);
  check(
    notFound?.name === 'ApiError' &&
      notFound.status === 404 &&
      notFound.message === 'frame not found',
    `client turns a 404 into ApiError with the server's text (${JSON.stringify(notFound)})`,
  );

  const wrongShape = await page.evaluate(`(async () => { ${load}
    try { await apiGet('/api/stream', { parse() { throw new Error('wrong shape'); } }); return null; }
    catch (e) { return e.message; } })()`);
  check(wrongShape === 'wrong shape', 'client rejects a reply its schema refuses');

  const query = await page.evaluate(`(async () => { ${load}
    const reply = await apiGet('/api/search/time', ${anySchema}, { limit: 1, session_id: undefined });
    return Array.isArray(reply.results) && reply.results.length <= 1; })()`);
  check(query === true, 'client sends query values and leaves out undefined ones');
}

/** The text of one row of the status box (as a browser expression). */
const metric = (id) => `(document.querySelector('[data-metric=${id}]')?.innerText ?? '')`;
const NOTHING = '—';

/** Sum of frame_count over every session, straight from the API. */
const framesInDatabase = async () =>
  sessionSchema
    .array()
    .parse(await (await fetch(`${API}/api/sessions`)).json())
    .reduce((total, session) => total + session.frame_count, 0);

async function checkLiveStats(page) {
  // Known inputs with known answers, run inside the page on the real module.
  const load = `const s = await import('/src/api/liveStats.js');`;
  const live = `(received, at) => ({ state: 'live', last_frame_at: at, counts: { received } })`;
  const results = await page.evaluate(`(async () => { ${load}
    const live = ${live};
    const t = (seconds) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
    let samples = [];
    for (const [received, second] of [[1, 0], [2, 2], [3, 4], [4, 6]]) {
      samples = s.nextFpsSamples(samples, live(received, t(second)));
    }
    const repeated = s.nextFpsSamples(samples, live(4, t(6)));
    let longRun = [];
    for (let i = 0; i <= 15; i += 1) longRun = s.nextFpsSamples(longRun, live(i, t(i * 2)));
    const frame = (session_id, delay) => ({
      session_id,
      captured_at: t(0),
      stored_at: new Date(Date.parse(t(0)) + delay).toISOString(),
    });
    return {
      fps: s.measuredFps(samples),
      oneSample: s.measuredFps(samples.slice(0, 1)),
      repeatedKept: repeated.length,
      window: longRun.length,
      restart: s.nextFpsSamples(samples, live(1, t(8))).length,
      offline: s.nextFpsSamples(samples, { ...live(5, t(8)), state: 'offline' }).length,
      medianOdd: s.medianDelayMs([frame(1, 900), frame(1, 100), frame(1, 300)], 1),
      medianEven: s.medianDelayMs([frame(1, 100), frame(1, 300)], 1),
      otherSession: s.medianDelayMs([frame(1, 200), frame(2, 999999)], 1),
      noFrames: s.medianDelayMs([frame(2, 200)], 1),
      total: s.totalStoredFrames([{ frame_count: 2 }, { frame_count: 5 }]),
    }; })()`);
  const expected = {
    fps: 0.5,
    oneSample: null,
    repeatedKept: 4,
    window: 6,
    restart: 0,
    offline: 0,
    medianOdd: 300,
    medianEven: 200,
    otherSession: 200,
    noFrames: null,
    total: 7,
  };
  for (const [name, value] of Object.entries(expected)) {
    check(results?.[name] === value, `liveStats ${name} = ${value} (got ${results?.[name]})`);
  }
}

async function checkStatusOffline(page) {
  const provider = providerStatusSchema.parse(
    await (await fetch(`${API}/api/provider`)).json(),
  ).provider;
  check(
    await page.waitFor(`${metric('provider')} === ${JSON.stringify(provider)}`, 5),
    `Status shows the API's provider (${provider})`,
  );
  check(
    await page.waitFor(`${metric('stream')} === 'offline'`, 5),
    'Status shows the stream as offline',
  );
  check((await page.evaluate(metric('fps'))) === NOTHING, 'fps shows — with no stream');
  check((await page.evaluate(metric('delay'))) === NOTHING, 'delay shows — with no stream');
  const total = await framesInDatabase();
  check(
    await page.waitFor(`${metric('frames')} === '${total}'`, 15),
    `frames stored matches the database (${total})`,
  );
}

const VIDEO = `document.querySelector('section[aria-label="Live video"] video')`;
const VIDEO_MESSAGE = `(document.querySelector('section[aria-label="Live video"] .video-message')?.innerText ?? '')`;
const SHOWS_WAITING = `${VIDEO_MESSAGE}.includes('Waiting for the camera')`;

/** Does the page's video show new pictures over 1.5 s? */
async function videoAdvances(page) {
  const before = await page.evaluate(`${VIDEO}.currentTime`);
  await sleep(1500);
  return (await page.evaluate(`${VIDEO}.currentTime`)) > before;
}

const listSessionIds = async () =>
  sessionSchema
    .array()
    .parse(await (await fetch(`${API}/api/sessions`)).json())
    .map((session) => session.id);

async function checkTabsKeepVideo(page) {
  await page.evaluate(`void (window.__video = ${VIDEO})`);
  for (const index of [1, 2, 0]) {
    await page.evaluate(`[...document.querySelectorAll('nav button')][${index}].click()`);
    await sleep(300);
  }
  check(await page.evaluate(`window.__video === ${VIDEO}`), 'tabs keep the same video element');
  check(await videoAdvances(page), 'video keeps playing after the tabs changed');
}

async function checkVideoWithoutApi(page) {
  await run('docker', ['compose', 'restart', '-t', '1', 'api']);
  check(
    await page.waitFor(headerHas('Socket: reconnecting'), 20),
    'API restart shows Socket: reconnecting',
  );
  check(await videoAdvances(page), 'video keeps playing while the API is away');
  check(await page.waitFor(headerHas('Stream: live'), 40), 'stream state returns to live');
}

async function checkVideo(page) {
  check(await page.waitFor(SHOWS_WAITING, 5), 'video says it is waiting before the stream');
  check((await page.evaluate(`${VIDEO}.videoWidth`)) === 0, 'video has no picture before it');

  const sessionsBefore = await listSessionIds();
  const publisher = startPublisher(rtspUrl('live'));
  try {
    const playing = await page.waitFor(`${VIDEO}.videoWidth === 640`, 40);
    check(playing, 'video shows the 640 px test stream');
    if (!playing) return;
    check(await videoAdvances(page), 'video time advances');
    check(!(await page.evaluate(`${VIDEO_MESSAGE} !== ''`)), 'no message covers the video');
    check(
      await page.evaluate(
        `performance.getEntriesByType('resource').some((r) => r.name === location.origin + '/live/whep')`,
      ),
      "the offer went to the dashboard's own address",
    );
    await checkTabsKeepVideo(page);
    await checkVideoWithoutApi(page);
  } finally {
    await stopPublisher(publisher);
    check(await page.waitFor(SHOWS_WAITING, 30), 'video returns to waiting after the stream stops');
    check(await page.evaluate(`${VIDEO}.srcObject === null`), 'video lets go of the stream');
    await waitStatus(offlineAndSettled, 15);
    const newIds = (await listSessionIds()).filter((id) => !sessionsBefore.includes(id));
    for (const id of newIds) await fetch(`${API}/api/sessions/${id}`, { method: 'DELETE' });
  }
}

async function checkLiveStream(page) {
  await page.evaluate('window.__notReloaded = true');
  const fixtures = ['bus', 'flower', 'sharp_text_en'];
  const publisher = startPublisher(rtspUrl('live'), slideshowInput(fixtures));
  try {
    check(
      await page.waitFor(headerHas('Stream: live'), 40),
      'page turns to Stream: live by itself',
    );
    check(
      await page.waitFor(
        `/opened: [1-9]/.test(document.querySelector('section[aria-label="Timeline"]').innerText)`,
        40,
      ),
      'frame_stored events reach the page',
    );
    await checkStatusLive(page);
    if (SCREENSHOT) await page.screenshot(SCREENSHOT);
  } finally {
    const { session_id: sessionId } = await streamStatus();
    await stopPublisher(publisher);
    check(await page.waitFor(headerHas('Stream: offline'), 30), 'page turns to Stream: offline');
    check(await page.evaluate('window.__notReloaded === true'), 'the page did not reload');
    check(
      await page.waitFor(
        `${metric('fps')} === '${NOTHING}' && ${metric('delay')} === '${NOTHING}'`,
        5,
      ),
      'fps and delay return to — after the stream stops',
    );
    await waitStatus((status) => status.state === 'offline', 15);
    if (sessionId) await fetch(`${API}/api/sessions/${sessionId}`, { method: 'DELETE' });
    // No event announces a delete, so only the panel's timer can bring this number back in line.
    const total = await framesInDatabase();
    check(
      await page.waitFor(`${metric('frames')} === '${total}'`, 15),
      `frames stored follows a delete with no event (${total})`,
    );
  }
}

async function checkStatusLive(page) {
  const { fps: requested } = await streamStatus();
  // ffmpeg hands over extra frames as it joins a stream (measured: 4 frames in the first 1.6 s). They
  // are real, but they say nothing about the steady rate, so wait until the 10 s window is past them.
  await sleep(11000);
  const hasFps = await page.waitFor(`parseFloat(${metric('fps')}) > 0`, 15);
  const shownFps = await page.evaluate(`parseFloat(${metric('fps')})`);
  check(
    hasFps && shownFps >= requested * 0.5 && shownFps <= requested * 1.5,
    `measured fps is close to the requested rate (${shownFps} against ${requested})`,
  );
  const hasDelay = await page.waitFor(`parseInt(${metric('delay')}, 10) > 0`, 15);
  const shownDelay = await page.evaluate(`parseInt(${metric('delay')}, 10)`);
  check(hasDelay && shownDelay < 2500, `pipeline delay is under 2500 ms (${shownDelay} ms)`);
}

async function checkReconnect(page) {
  await run('docker', ['compose', 'restart', '-t', '1', 'api']);
  // The restart can finish before the first poll, so the socket drop is checked with the page's
  // retry state, which lasts at least the first 2 s wait.
  const dropped = await page.waitFor(
    `${headerHas('Socket: reconnecting')} && ${headerHas('Stream: unknown')}`,
    20,
  );
  check(dropped, 'page shows Socket: reconnecting and Stream: unknown when the API goes away');
  check(
    await page.waitFor(`${metric('frames')} === '${NOTHING}'`, 2),
    'frames stored shows — while the socket is down',
  );
  check(await page.waitFor(headerHas('Socket: connected'), 40), 'socket reconnects by itself');
  check(
    await page.waitFor(headerHas('Stream: offline'), 10),
    'stream state returns after reconnect',
  );
}

async function checkBrowser(browserPath) {
  console.log('== Dashboard in a real browser ==');
  const before = await streamStatus();
  if (before.state !== 'offline') {
    check(
      false,
      `the stream must be offline before this check (state: ${before.state}); stop the phone`,
    );
    return;
  }

  const page = await openPage(browserPath, WEB);
  try {
    const connected = await page.waitFor(
      `!!document.querySelector('header') && ${headerHas('Socket: connected')}`,
      20,
    );
    check(connected, 'React rendered and the socket connected');
    if (!connected) return;
    check(await page.waitFor(headerHas('Stream: offline'), 5), 'page shows the stream state');

    const sessions = sessionSchema.array().parse(await (await fetch(`${API}/api/sessions`)).json());
    check(
      await page.waitFor(`${metric('sessions')} === '${sessions.length}'`, 5),
      `Status panel matches the database (${sessions.length} sessions)`,
    );
    await checkLiveStats(page);
    await checkStatusOffline(page);

    check(
      await page.evaluate(`!!document.querySelector('main') && !!document.querySelector('nav')`),
      'page has main and nav landmarks',
    );
    await checkTabs(page);
    await checkClient(page);
    await checkVideo(page);
    await checkLiveStream(page);
    await checkReconnect(page);
    check(
      page.pageErrors.length === 0,
      `no console errors (${page.pageErrors.join(' | ') || 'none'})`,
    );
  } finally {
    await page.close();
  }
}

const proxyOk = await checkProxy();
if (!proxyOk) {
  console.log('  (browser checks not run: the proxy is not working)');
  process.exit(1);
}
const browserPath = findBrowser();
if (!browserPath) {
  console.log('  SKIP  no Brave or Chrome in /Applications: the browser checks did not run');
  process.exit(3);
}
await checkBrowser(browserPath);
process.exit(failed ? 1 : 0);

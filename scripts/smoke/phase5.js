// Phase 5 smoke check: the dashboard, first through its proxy, then in a real headless browser.
// Exit code: 0 = all passed, 1 = something failed, 3 = no browser installed (verify shows a SKIP).
// It publishes short test streams, deletes the sessions it made, and restarts the API container twice.
// WEB_URL points it at another dashboard (used to prove that a broken proxy makes it fail).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sessionSchema, streamStatusSchema, wsMessageSchema } from '@blindassist/shared';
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
    if (SCREENSHOT) await page.screenshot(SCREENSHOT);
  } finally {
    const { session_id: sessionId } = await streamStatus();
    await stopPublisher(publisher);
    check(await page.waitFor(headerHas('Stream: offline'), 30), 'page turns to Stream: offline');
    check(await page.evaluate('window.__notReloaded === true'), 'the page did not reload');
    await waitStatus((status) => status.state === 'offline', 15);
    if (sessionId) await fetch(`${API}/api/sessions/${sessionId}`, { method: 'DELETE' });
  }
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
      await page.waitFor(
        `document.querySelector('section[aria-label="Status"]').innerText.includes('Saved sessions: ${sessions.length}')`,
        5,
      ),
      `Status panel matches the database (${sessions.length} sessions)`,
    );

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

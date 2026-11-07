// Phase 3 smoke check, run on the host against the running containers:
//   node scripts/smoke/phase3.js [section]      (sections: mediamtx, publisher, sampler, resilience, events)
// Needs ffmpeg + ffprobe on the host (brew install ffmpeg): they play the role of the phone by
// publishing a test video to MediaMTX over RTSP. The real browser/phone path (WebRTC/WHIP) is
// checked by hand once (see docs/services/streaming.md → "How to test it by hand").
// Exit code 1 = at least one check failed.
import { spawn, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import {
  frameSchema,
  sessionSchema,
  streamStatusSchema,
  wsMessageSchema,
} from '@blindassist/shared';

// Publisher credentials live in .env (D-036). Node ≥ 20.12 can load a .env file by itself.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url).pathname);
} catch {
  // no .env yet: fall back to the .env.example defaults below
}
const PUBLISH_USER = process.env.PUBLISH_USER ?? 'phone';
const PUBLISH_PASS = process.env.PUBLISH_PASS ?? 'change-me';
const MEDIAMTX_HOST = process.env.MEDIAMTX_HOST ?? 'localhost';
const RTSP = `rtsp://${MEDIAMTX_HOST}:8554`;
const WEBRTC = `http://${MEDIAMTX_HOST}:8889`;
const API = process.env.API_URL ?? 'http://localhost:3000';

let failed = false;
function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `rtsp://user:pass@host:8554/<path>`, or without credentials when `user` is null. */
function rtspUrl(path, user = PUBLISH_USER, pass = PUBLISH_PASS) {
  const auth = user === null ? '' : `${encodeURIComponent(user)}:${encodeURIComponent(pass)}@`;
  return `rtsp://${auth}${MEDIAMTX_HOST}:8554/${path}`;
}

/**
 * Start ffmpeg publishing to MediaMTX over RTSP (this is what the phone does, minus WebRTC).
 * `input` = ffmpeg input arguments; the default is a moving test pattern.
 * @returns {{ child: import('node:child_process').ChildProcess, stderr: () => string, done: Promise<number|null> }}
 */
function startPublisher(url, input = ['-re', '-f', 'lavfi', '-i', 'testsrc=size=640x480:rate=15']) {
  const args = ['-hide_banner', '-loglevel', 'error', ...input];
  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-tune',
    'zerolatency',
    '-pix_fmt',
    'yuv420p',
  );
  args.push('-g', '15', '-f', 'rtsp', '-rtsp_transport', 'tcp', url);
  const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (chunk) => (err += chunk));
  const done = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, stderr: () => err, done };
}

/** Stop a publisher and wait until ffmpeg has really exited. */
async function stopPublisher(publisher) {
  publisher.child.kill('SIGINT');
  await Promise.race([publisher.done, sleep(3000)]);
  publisher.child.kill('SIGKILL');
}

/** Run ffprobe on a stream; returns "codec,width,height" or '' when the stream cannot be read. */
function probe(url) {
  return new Promise((resolve) => {
    const args = ['-v', 'error', '-rtsp_transport', 'tcp', '-select_streams', 'v:0'];
    args.push('-show_entries', 'stream=codec_name,width,height', '-of', 'csv=p=0', url);
    const child = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), 8000);
    child.on('exit', () => {
      clearTimeout(timer);
      resolve(out.trim());
    });
  });
}

/** Keep probing until the stream is readable (MediaMTX needs a moment after the publisher starts). */
async function waitReadable(url, seconds = 10) {
  for (let i = 0; i < seconds; i++) {
    const info = await probe(url);
    if (info) return info;
    await sleep(1000);
  }
  return '';
}

/** POST a (deliberately invalid) SDP offer: enough to see whether auth lets us past the door. */
async function postSdp(url, auth) {
  const headers = { 'content-type': 'application/sdp' };
  if (auth) headers.authorization = `Basic ${Buffer.from(auth).toString('base64')}`;
  const response = await fetch(url, { method: 'POST', headers, body: 'v=0\r\n' });
  return { status: response.status, body: await response.text() };
}

async function sectionMediamtx() {
  console.log('== mediamtx ==');

  // 1. Publishing needs the right credentials (D-036): a refused publish makes ffmpeg exit with an error.
  for (const [label, url] of [
    ['no credentials', rtspUrl('live', null)],
    ['wrong password', rtspUrl('live', PUBLISH_USER, `${PUBLISH_PASS}-wrong`)],
    [
      'the yml placeholder credentials',
      rtspUrl('live', 'placeholder-user', 'placeholder-pass-overridden-by-env'),
    ],
  ]) {
    const publisher = startPublisher(url);
    const code = await Promise.race([publisher.done, sleep(8000).then(() => 'timeout')]);
    if (code === 'timeout') await stopPublisher(publisher);
    check(
      code !== 'timeout' && code !== 0 && /401/.test(publisher.stderr()),
      `RTSP publish with ${label} → refused (401)`,
    );
  }

  // 2. Only the path `live` exists (D-035).
  {
    const publisher = startPublisher(rtspUrl('other'));
    const code = await Promise.race([publisher.done, sleep(8000).then(() => 'timeout')]);
    if (code === 'timeout') await stopPublisher(publisher);
    check(code !== 'timeout' && code !== 0, 'RTSP publish to path "other" → refused');
  }

  // 3. With the .env credentials the stream is accepted and anyone can read it (read is open, D-036).
  const publisher = startPublisher(rtspUrl('live'));
  try {
    const info = await waitReadable(`${RTSP}/live`);
    check(
      info === 'h264,640,480',
      `RTSP publish with .env credentials → readable without credentials (${info || 'nothing'})`,
    );
    check(publisher.child.exitCode === null, 'publisher still streaming (not kicked off)');

    // 4. WebRTC HTTP endpoints. The SDP is fake on purpose (a real one needs a WebRTC stack): when auth
    //    lets us in, MediaMTX rejects the SDP itself with another 4xx (400/406); refused auth is always 401.
    const pastAuth = (r) => r.status >= 400 && r.status < 500 && r.status !== 401;
    const whipNone = await postSdp(`${WEBRTC}/live/whip`);
    check(
      whipNone.status === 401,
      `WHIP publish without credentials → 401 (got ${whipNone.status})`,
    );
    const whipWrong = await postSdp(`${WEBRTC}/live/whip`, `${PUBLISH_USER}:${PUBLISH_PASS}-wrong`);
    check(
      whipWrong.status === 401,
      `WHIP publish with a wrong password → 401 (got ${whipWrong.status})`,
    );
    const whipGood = await postSdp(`${WEBRTC}/live/whip`, `${PUBLISH_USER}:${PUBLISH_PASS}`);
    check(
      pastAuth(whipGood),
      `WHIP publish with .env credentials → past auth, fake SDP rejected (${whipGood.status} ${whipGood.body.trim()})`,
    );
    const whepOpen = await postSdp(`${WEBRTC}/live/whep`);
    check(
      pastAuth(whepOpen),
      `WHEP play without credentials → past auth, fake SDP rejected (${whepOpen.status} ${whepOpen.body.trim()})`,
    );
    const whepOther = await postSdp(`${WEBRTC}/other/whep`);
    check(
      whepOther.status >= 400 && /not configured/.test(whepOther.body),
      `WHEP play of path "other" → refused, path not configured (got ${whepOther.status})`,
    );
    const options = await fetch(`${WEBRTC}/live/whep`, { method: 'OPTIONS' });
    check(
      options.status === 204,
      `WHEP OPTIONS (browser CORS preflight) → 204 (got ${options.status})`,
    );
    const player = await fetch(`${WEBRTC}/live/`);
    check(
      player.ok && /html/i.test(player.headers.get('content-type') ?? ''),
      'MediaMTX built-in WHEP player page answers',
    );
  } finally {
    await stopPublisher(publisher);
  }

  // 5. Once the publisher is gone, the stream disappears (the sampler relies on this to see "offline").
  await sleep(1000);
  check(
    (await probe(`${RTSP}/live`)) === '',
    'after the publisher stops, the stream is no longer readable',
  );
}

/**
 * P3-T02: the browser publisher page. The real webcam → WHIP → WHEP path needs a camera and a person,
 * so it is checked by hand (docs/services/streaming.md); here we check everything around it.
 */
async function sectionPublisher() {
  console.log('== publisher ==');
  const page = await fetch(`${API}/dev/publish`);
  const html = await page.text();
  check(
    page.ok && /text\/html/.test(page.headers.get('content-type') ?? ''),
    `GET /dev/publish → HTML page (${page.status})`,
  );
  check(/src="publish\.js"/.test(html), 'page loads publish.js');

  const script = await fetch(`${API}/dev/publish.js`);
  const js = await script.text();
  check(
    script.ok && /javascript/.test(script.headers.get('content-type') ?? ''),
    `GET /dev/publish.js → JavaScript (${script.status})`,
  );
  check(
    /\/live\/whip/.test(js) && /application\/sdp/.test(js),
    'script POSTs an SDP offer to /live/whip',
  );

  // D-040: the secret is typed by the developer, never served (anyone on the LAN can open the page).
  check(
    !html.includes(PUBLISH_PASS) && !js.includes(PUBLISH_PASS),
    'page and script do not contain PUBLISH_PASS',
  );

  // The page (origin :3000) calls MediaMTX (:8889) with an Authorization header, so the browser first
  // asks MediaMTX for permission (CORS preflight). Without these answers the browser blocks the POST.
  const preflight = await fetch(`${WEBRTC}/live/whip`, {
    method: 'OPTIONS',
    headers: {
      origin: 'http://localhost:3000',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization, content-type',
    },
  });
  const allowOrigin = preflight.headers.get('access-control-allow-origin') ?? '';
  const allowHeaders = (preflight.headers.get('access-control-allow-headers') ?? '').toLowerCase();
  check(
    preflight.status < 300 && (allowOrigin === '*' || allowOrigin === 'http://localhost:3000'),
    `WHIP CORS preflight from the API origin → allowed (${preflight.status}, allow-origin "${allowOrigin}")`,
  );
  check(
    allowHeaders.includes('authorization') && allowHeaders.includes('content-type'),
    `WHIP CORS preflight allows Authorization + Content-Type headers ("${allowHeaders}")`,
  );
}

/** GET /api/stream, validated with the shared schema (throws if the API sends a wrong shape). */
async function streamStatus() {
  return streamStatusSchema.parse(await (await fetch(`${API}/api/stream`)).json());
}

/** Poll GET /api/stream until `test(status)` is true or `seconds` run out; returns the last status. */
async function waitStatus(test, seconds) {
  let status = await streamStatus();
  for (let i = 0; i < seconds && !test(status); i++) {
    await sleep(1000);
    status = await streamStatus();
  }
  return status;
}

/** Folder of the vision fixtures (the pictures the smoke checks stream or upload). */
const FIXTURES_DIR = new URL('../../services/vision/fixtures/', import.meta.url).pathname;

/**
 * ffmpeg input arguments for a slideshow: 12 s of plain grey, then each fixture as a still image
 * looped for 5 s at 15 fps, scaled and padded to the phone's 640×480, all joined one after another
 * (concat). The grey lead-in gives the sampler time to connect (its retry wait can be 10 s, D-042);
 * vision rejects grey frames (no contrast), so they never become stored frames.
 * @param {string[]} fixtures  fixture names without `.jpg`
 */
function slideshowInput(fixtures) {
  const input = ['-re', '-f', 'lavfi', '-t', '12', '-i', 'color=c=gray:s=640x480:r=15'];
  const filters = ['[0:v]setsar=1[v0]'];
  fixtures.forEach((name, i) => {
    input.push(
      '-re',
      '-loop',
      '1',
      '-framerate',
      '15',
      '-t',
      '5',
      '-i',
      `${FIXTURES_DIR}${name}.jpg`,
    );
    filters.push(
      `[${i + 1}:v]scale=640:480:force_original_aspect_ratio=decrease,` +
        `pad=640:480:(ow-iw)/2:(oh-ih)/2,setsar=1[v${i + 1}]`,
    );
  });
  const parts = fixtures.length + 1;
  const join = `${filters.map((_, i) => `[v${i}]`).join('')}concat=n=${parts}:v=1[out]`;
  input.push('-filter_complex', [...filters, join].join(';'), '-map', '[out]');
  return input;
}

/**
 * P3-T03: the API's ffmpeg sampler (D-037, D-041). A slideshow of vision fixtures plays the role of
 * the phone: sign in English, sign in French, a bus, a flower — 5 s each. The sampler must open a
 * session, store frames that went through vision (OCR + objects), and close the session when the
 * publisher stops.
 */
async function sectionSampler() {
  console.log('== sampler ==');
  const fixtures = ['sharp_text_en', 'sharp_text_fr', 'bus', 'flower'];

  // 1. Nothing publishes yet (an earlier section's publisher may need a moment to be noticed).
  const before = await waitStatus((s) => s.state !== 'live', 15);
  check(
    before.state !== 'live' && before.session_id === null,
    `GET /api/stream before publishing → schema-valid, not live (${before.state})`,
  );

  // 2. Publish the slideshow. It starts with 12 s of plain grey: after an idle period the sampler's
  //    retry wait has grown to 10 s (D-042), so the pictures must not start before it has connected.
  //    Vision rejects the grey frames (no contrast), so they do not change the stored frames. Then
  //    each picture is a still image looped for 5 s at 15 fps, scaled and padded to the phone's
  //    640×480; all inputs are joined one after another (concat).
  const input = slideshowInput(fixtures);
  const startCounts = before.counts;
  const publisher = startPublisher(rtspUrl('live'), input);

  let sessionId = null;
  try {
    // 3. The sampler connects within its retry wait (≤ 10 s) and frames start being stored.
    const live = await waitStatus(
      (s) => s.state === 'live' && s.counts.stored - startCounts.stored >= 2,
      40,
    );
    sessionId = live.session_id;
    check(live.state === 'live', `sampler goes live while publishing (${live.state})`);
    check(sessionId !== null, `a session is opened for the connection (id ${sessionId})`);

    // Let the slideshow finish so every picture had its turn (12 s grey + 20 s of pictures).
    await Promise.race([publisher.done, sleep(25000)]);
  } finally {
    await stopPublisher(publisher);
  }

  // 4. Publisher gone → ffmpeg times out/ends → offline, and the session gets its end time.
  // The last frame may still be inside ingest (vision ≈ 1 s) when ffmpeg ends: also wait until every
  // received frame has an outcome.
  const settled = (s) =>
    s.counts.received - s.counts.dropped_busy ===
    s.counts.stored + s.counts.dropped + s.counts.already_stored + s.counts.errors;
  const after = await waitStatus((s) => s.state === 'offline' && settled(s), 15);
  check(after.state === 'offline', `after the publisher stops → offline (${after.state})`);
  const c = after.counts;
  const delta = (key) => c[key] - startCounts[key];
  check(
    delta('received') >= 10,
    `sampler received about 1 frame per second (${delta('received')} in ~20 s)`,
  );
  check(
    delta('received') ===
      delta('stored') +
        delta('dropped') +
        delta('already_stored') +
        delta('dropped_busy') +
        delta('errors'),
    `every received frame is accounted for (stored ${delta('stored')}, dropped ${delta('dropped')}, ` +
      `already_stored ${delta('already_stored')}, busy ${delta('dropped_busy')}, errors ${delta('errors')})`,
  );
  check(delta('errors') === 0, `no ingest errors (${after.last_error ?? 'none'})`);
  if (sessionId === null) return;

  const session = sessionSchema.parse(
    await (await fetch(`${API}/api/sessions/${sessionId}`)).json(),
  );
  check(session.source === 'webrtc', `session source is "webrtc" (D-041) (${session.source})`);
  check(session.ended_at !== null, 'session has ended_at once the stream stopped');
  check(
    session.frame_count >= fixtures.length - 1,
    `the session holds one frame per picture, near-duplicates dropped (${session.frame_count} frames)`,
  );

  // 5. The stored frames went through the full vision pipeline (OCR + object detection).
  const reply = await (
    await fetch(`${API}/api/search/time?session_id=${sessionId}&limit=100`)
  ).json();
  const frames = frameSchema.array().parse(reply.results);
  const allText = frames.map((f) => f.ocr_text.toUpperCase()).join(' ');
  check(/EXIT|OPEN/.test(allText), 'OCR read the English sign from the stream (EXIT/OPEN)');
  check(
    /SORTIE|SECOURS/.test(allText),
    'OCR read the French sign from the stream (SORTIE/SECOURS)',
  );
  check(
    frames.some((f) => f.objects.some((o) => o.label === 'bus')),
    'object detection found the bus in a streamed frame',
  );

  // 6. Clean up: the smoke session is test data.
  const deleted = await fetch(`${API}/api/sessions/${sessionId}`, { method: 'DELETE' });
  check(deleted.status === 204, `smoke session deleted (${deleted.status})`);
}

/** POST /api/stream/settings; returns { status, body }. */
async function postSettings(body) {
  const response = await fetch(`${API}/api/stream/settings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

/** Frames that are neither finished nor thrown away: one in ingest + one in the slot at most. */
const outstanding = (s) =>
  s.counts.received -
  s.counts.dropped_busy -
  s.counts.stored -
  s.counts.dropped -
  s.counts.already_stored -
  s.counts.errors;

/** Offline and every received frame has an outcome (the last ingest may finish after ffmpeg ends). */
const offlineAndSettled = (s) => s.state === 'offline' && outstanding(s) === 0;

/** A rotating sign: every frame looks new to dedupe and has text, so vision runs OCR on each one. */
function rotatingSignInput(seconds) {
  const dir = new URL('../../services/vision/fixtures/', import.meta.url).pathname;
  // prettier-ignore
  return [
    '-re', '-loop', '1', '-framerate', '15', '-t', String(seconds), '-i', `${dir}sharp_text_en.jpg`,
    '-vf', 'scale=640:480:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2,' +
      'rotate=t*0.8:fillcolor=white',
  ];
}

/**
 * P3-T04: sampler resilience (D-038, D-042) — the stream is killed and restarted, MediaMTX itself is
 * restarted, vision is overloaded, eco mode is switched on and off. The sampler must recover on its
 * own every time, never queue frames, and keep its counters balanced.
 */
async function sectionResilience() {
  console.log('== resilience ==');
  const defaultFps = Number(process.env.SAMPLE_FPS ?? 1);
  const sessionIds = new Set();
  const remember = (s) => s.session_id !== null && sessionIds.add(s.session_id);
  let publisher = null;

  // 1. Bad settings bodies are refused (Zod, strict) and change nothing.
  for (const body of [{}, { fps: 0 }, { fps: 10 }, { eco: 'yes' }, { ecco: true }]) {
    const reply = await postSettings(body);
    check(
      reply.status === 400,
      `POST /api/stream/settings ${JSON.stringify(body)} → 400 (${reply.status})`,
    );
  }
  const start = await waitStatus((s) => s.state !== 'live', 15);
  check(
    start.eco === false && start.fps === defaultFps,
    `settings unchanged by refused bodies (fps ${start.fps}, eco ${start.eco})`,
  );

  try {
    // 2. Stream up → live, the backoff is back at its 2 s minimum.
    publisher = startPublisher(rtspUrl('live'));
    const live1 = await waitStatus((s) => s.state === 'live' && s.session_id !== null, 25);
    remember(live1);
    check(
      live1.state === 'live',
      `sampler goes live (${live1.state}, session ${live1.session_id})`,
    );
    check(live1.retry_delay_ms === 2000, `retry delay is 2 s while live (${live1.retry_delay_ms})`);

    // 3. Kill the publisher hard (like a phone losing Wi-Fi) → offline, session closed.
    publisher.child.kill('SIGKILL');
    await publisher.done;
    publisher = null;
    const off1 = await waitStatus(offlineAndSettled, 15);
    check(off1.state === 'offline', `publisher killed → offline (${off1.state})`);
    if (live1.session_id !== null) {
      const s1 = sessionSchema.parse(
        await (await fetch(`${API}/api/sessions/${live1.session_id}`)).json(),
      );
      check(s1.ended_at !== null, `session ${s1.id} ended after the kill`);
    }

    // 4. Nobody publishes → the wait between retries grows 2 → 4 → 8 → 10 s and stops there.
    const delays = [];
    for (let i = 0; i < 26; i++) {
      delays.push((await streamStatus()).retry_delay_ms);
      await sleep(1000);
    }
    const steps = [...new Set(delays)];
    check(
      steps.includes(4000) && steps.includes(8000) && steps.at(-1) === 10000,
      `backoff grows while nobody publishes (${steps.join(' → ')} ms)`,
    );
    check(Math.max(...delays) <= 10000, `backoff never above 10 s (max ${Math.max(...delays)} ms)`);
    check(
      delays.every((d, i) => i === 0 || d >= delays[i - 1]),
      'backoff never shrinks while nobody publishes',
    );

    // 5. Stream comes back → picked up within the 10 s wait, in a NEW session, backoff reset.
    publisher = startPublisher(rtspUrl('live'));
    const live2 = await waitStatus(
      (s) => s.state === 'live' && s.session_id !== null && s.session_id !== live1.session_id,
      20,
    );
    remember(live2);
    check(live2.state === 'live', `stream restarted → live again within ~12 s (${live2.state})`);
    check(
      live2.session_id !== null && live2.session_id !== live1.session_id,
      `a new session for the new connection (${live1.session_id} → ${live2.session_id})`,
    );
    check(live2.retry_delay_ms === 2000, `backoff reset to 2 s (${live2.retry_delay_ms})`);

    // 6. Eco mode on → ffmpeg restarts at 0.33 fps, same session (D-042), ~1 frame every 3 s.
    const ecoReply = await postSettings({ eco: true });
    check(
      ecoReply.status === 200 && ecoReply.body.eco === true && ecoReply.body.fps === 0.33,
      `POST {eco: true} → eco on, fps 0.33 (${ecoReply.status}, fps ${ecoReply.body.fps})`,
    );
    const ecoLive = await waitStatus(
      (s) => s.state === 'live' && s.counts.received > ecoReply.body.counts.received,
      15,
    );
    check(
      ecoLive.session_id === live2.session_id,
      `eco restart keeps the session (${live2.session_id} → ${ecoLive.session_id})`,
    );
    const ecoStart = ecoLive.counts.received;
    await sleep(15000);
    const ecoCount = (await streamStatus()).counts.received - ecoStart;
    check(ecoCount >= 3 && ecoCount <= 7, `eco mode: ${ecoCount} frames in 15 s (expected ~5)`);
    const ecoOff = await postSettings({ eco: false });
    check(
      ecoOff.status === 200 && ecoOff.body.eco === false && ecoOff.body.fps === defaultFps,
      `POST {eco: false} → back to ${defaultFps} fps (${ecoOff.body.fps})`,
    );
    await stopPublisher(publisher);
    publisher = null;
    await waitStatus(offlineAndSettled, 15);

    // 7. Vision overloaded: 5 fps of a rotating sign (OCR on every frame, ~0.4 s each). The slot
    //    must throw away old frames (dropped_busy) instead of queueing: never more than 2 outstanding.
    const fastReply = await postSettings({ fps: 5 });
    check(fastReply.body.fps === 5, `POST {fps: 5} accepted (${fastReply.body.fps})`);
    publisher = startPublisher(rtspUrl('live'), rotatingSignInput(60));
    const busyLive = await waitStatus((s) => s.state === 'live' && s.session_id !== null, 20);
    remember(busyLive);
    let maxOutstanding = 0;
    for (let i = 0; i < 15; i++) {
      maxOutstanding = Math.max(maxOutstanding, outstanding(await streamStatus()));
      await sleep(1000);
    }
    await stopPublisher(publisher);
    publisher = null;
    const busyEnd = await waitStatus(offlineAndSettled, 15);
    const busyDelta = (key) => busyEnd.counts[key] - busyLive.counts[key];
    check(
      busyDelta('dropped_busy') > 0,
      `old frames replaced while vision is busy (dropped_busy +${busyDelta('dropped_busy')})`,
    );
    check(
      maxOutstanding <= 2,
      `no queue: at most 2 frames outstanding at any poll (max ${maxOutstanding})`,
    );
    check(
      offlineAndSettled(busyEnd),
      `every frame accounted for after stop (outstanding ${outstanding(busyEnd)})`,
    );
    check(
      busyDelta('errors') === 0,
      `no ingest errors under load (${busyEnd.last_error ?? 'none'})`,
    );
    await postSettings({ fps: defaultFps });

    // 8. MediaMTX itself restarts (server side drop) → the sampler recovers without help.
    publisher = startPublisher(rtspUrl('live'));
    const live3 = await waitStatus((s) => s.state === 'live' && s.session_id !== null, 20);
    remember(live3);
    spawnSync('docker', ['compose', 'restart', 'mediamtx'], { stdio: 'ignore' });
    await Promise.race([publisher.done, sleep(5000)]);
    publisher.child.kill('SIGKILL');
    publisher = null;
    const off3 = await waitStatus((s) => s.state !== 'live', 15);
    check(off3.state !== 'live', `MediaMTX restarted → sampler sees the drop (${off3.state})`);
    // MediaMTX may need a few seconds before it accepts a publisher again.
    for (let attempt = 0; attempt < 10 && !publisher; attempt++) {
      const candidate = startPublisher(rtspUrl('live'));
      const exited = await Promise.race([
        candidate.done.then(() => true),
        sleep(3000).then(() => false),
      ]);
      if (exited) await sleep(2000);
      else publisher = candidate;
    }
    const live4 = await waitStatus(
      (s) => s.state === 'live' && s.session_id !== null && s.session_id !== live3.session_id,
      25,
    );
    remember(live4);
    check(
      live4.state === 'live',
      `after the MediaMTX restart the sampler is live again (${live4.state})`,
    );
  } finally {
    if (publisher) await stopPublisher(publisher);
    await postSettings({ fps: defaultFps, eco: false }); // leave the API as we found it
  }

  // 9. Clean up: the smoke sessions are test data.
  await waitStatus(offlineAndSettled, 15);
  let deleted = 0;
  for (const id of sessionIds) {
    const reply = await fetch(`${API}/api/sessions/${id}`, { method: 'DELETE' });
    if (reply.status === 204) deleted += 1;
  }
  check(deleted === sessionIds.size, `smoke sessions deleted (${deleted}/${sessionIds.size})`);
}

/**
 * Open a WebSocket to the API's /ws (Node 22 has a built-in WebSocket client) and record every
 * message. `messages` = parsed messages; `invalid` = messages that failed wsMessageSchema.
 */
function openEvents(path = '/ws') {
  const url = API.replace(/^http/, 'ws') + path;
  const socket = new WebSocket(url);
  const client = { socket, messages: [], invalid: [] };
  socket.onmessage = (event) => {
    const result = wsMessageSchema.safeParse(JSON.parse(event.data));
    if (result.success) client.messages.push(result.data);
    else client.invalid.push(event.data);
  };
  client.opened = new Promise((resolve) => {
    socket.onopen = () => resolve(true);
    socket.onerror = () => resolve(false);
    socket.onclose = () => resolve(false);
  });
  return client;
}

/**
 * Wait until `client` has a message passing `test` (checked every 200 ms); returns it or null.
 * `from` = index of the first message to look at (to ignore messages from before a step).
 */
async function waitMessage(client, test, seconds, from = 0) {
  for (let waited = 0; waited <= seconds * 1000; waited += 200) {
    const found = client.messages.slice(from).find(test);
    if (found) return found;
    await sleep(200);
  }
  return null;
}

/**
 * P3-T05: WebSocket events (D-039, D-043). Two clients listen on /ws while a fixture slideshow is
 * published (the phone's role) and while a frame is uploaded: both must be told about the stream
 * going live, every stored frame, and the stream going offline — each message schema-valid.
 */
async function sectionEvents() {
  console.log('== events ==');
  // 1. A wrong path is refused; /ws opens and sends the current status at once.
  const wrong = openEvents('/ws-nope');
  check(!(await wrong.opened), 'WebSocket on another path (/ws-nope) is refused');

  const a = openEvents();
  const b = openEvents();
  check((await a.opened) && (await b.opened), 'two clients connect to ws://…/ws');
  const first = await waitMessage(a, () => true, 2);
  check(
    first?.type === 'stream_status',
    `first message is a schema-valid stream_status snapshot (${first?.type ?? 'nothing'}, ${first?.data.state})`,
  );
  // An earlier section's publisher may still be winding down: start from an offline sampler.
  await waitStatus((s) => s.state !== 'live', 15);
  const mark = { a: a.messages.length, b: b.messages.length }; // only look at messages after this

  // 2. Publish a slideshow: an English sign then a bus.
  const fixtures = ['sharp_text_en', 'bus'];
  const publisher = startPublisher(rtspUrl('live'), slideshowInput(fixtures));
  let sessionId = null;
  let uploadSession = null;
  try {
    const live = await waitMessage(
      a,
      (m) => m.type === 'stream_status' && m.data.state === 'live' && m.data.session_id !== null,
      40,
      mark.a,
    );
    sessionId = live?.data.session_id ?? null;
    check(live !== null, `stream_status "live" with a session pushed (session ${sessionId})`);
    const stored = await waitMessage(
      a,
      (m) => m.type === 'frame_stored' && m.data.session_id === sessionId,
      30,
      mark.a,
    );
    check(
      stored !== null,
      `frame_stored pushed for the stream session (frame ${stored?.data.frame_id})`,
    );
    if (stored) {
      const reply = await fetch(`${API}/api/frames/${stored.data.frame_id}`);
      const row = reply.ok ? frameSchema.parse(await reply.json()) : null;
      check(row?.session_id === sessionId, `frame_stored.frame_id exists in GET /api/frames/:id`);
      check(
        row !== null &&
          row.ocr_text === stored.data.ocr_text &&
          row.captured_at.slice(0, 19) === stored.data.captured_at.slice(0, 19) &&
          JSON.stringify(row.objects.map((o) => o.label)) === JSON.stringify(stored.data.labels),
        `event matches the stored row (ocr "${stored.data.ocr_text.slice(0, 20).trim()}", labels [${stored.data.labels}])`,
      );
      const thumb = await fetch(`${API}${stored.data.thumb_url}`);
      check(
        thumb.status === 200 && (thumb.headers.get('content-type') ?? '').startsWith('image/'),
        `frame_stored.thumb_url serves an image (${thumb.status})`,
      );
    }

    // 3. An uploaded frame goes through the same ingest → it is announced too.
    const created = await fetch(`${API}/api/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'smoke events upload' }),
    });
    uploadSession = sessionSchema.parse(await created.json()).id;
    const form = new FormData();
    form.append('session_id', String(uploadSession));
    const image = await readFile(`${FIXTURES_DIR}flower.jpg`);
    form.append('image', new Blob([image], { type: 'image/jpeg' }), 'flower.jpg');
    const uploaded = await fetch(`${API}/api/frames`, { method: 'POST', body: form });
    const uploadedId = (await uploaded.json()).frame_id;
    const upEvent = await waitMessage(
      b,
      (m) => m.type === 'frame_stored' && m.data.session_id === uploadSession,
      5,
    );
    check(
      uploaded.status === 201 && upEvent?.data.frame_id === uploadedId,
      `POST /api/frames upload → frame_stored on the other client (frame ${uploadedId})`,
    );

    await Promise.race([publisher.done, sleep(20000)]); // let the slideshow finish
  } finally {
    await stopPublisher(publisher);
  }

  // 4. Publisher gone → "offline" is pushed (ffmpeg notices within a few seconds).
  const offline = await waitMessage(
    a,
    (m) => m.type === 'stream_status' && m.data.state === 'offline' && m.data.counts.received > 0,
    20,
    mark.a,
  );
  check(offline !== null, 'stream_status "offline" pushed after the publisher stops');

  // 5. Both clients saw the same stream events, and nothing failed the schema.
  const storedIds = (client, key) =>
    client.messages
      .slice(mark[key])
      .filter((m) => m.type === 'frame_stored' && m.data.session_id === sessionId)
      .map((m) => m.data.frame_id)
      .join(',');
  check(
    storedIds(a, 'a') !== '' && storedIds(a, 'a') === storedIds(b, 'b'),
    `both clients received the same frame_stored events ([${storedIds(a, 'a')}] vs [${storedIds(b, 'b')}])`,
  );
  const total = a.messages.length + b.messages.length;
  check(
    a.invalid.length + b.invalid.length === 0 && total > 0,
    `every message passed wsMessageSchema (${total} valid, ${a.invalid.length + b.invalid.length} invalid)`,
  );
  a.socket.close();
  b.socket.close();

  // 6. Clean up the test sessions (extra frames would disturb the phase-2 search checks).
  for (const id of [sessionId, uploadSession]) {
    if (id === null) continue;
    const reply = await fetch(`${API}/api/sessions/${id}`, { method: 'DELETE' });
    check(reply.status === 204, `smoke session ${id} deleted (${reply.status})`);
  }
}

const SECTIONS = {
  mediamtx: sectionMediamtx,
  publisher: sectionPublisher,
  sampler: sectionSampler,
  resilience: sectionResilience,
  events: sectionEvents,
};

const wanted = process.argv[2] ? [process.argv[2]] : Object.keys(SECTIONS);
for (const name of wanted) {
  if (!SECTIONS[name]) {
    console.error(`unknown section "${name}" (known: ${Object.keys(SECTIONS).join(', ')})`);
    process.exit(2);
  }
  await SECTIONS[name]();
}
process.exit(failed ? 1 : 0);

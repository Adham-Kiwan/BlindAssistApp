// Phase 3 smoke check, run on the host against the running containers:
//   node scripts/smoke/phase3.js [section]      (sections: mediamtx, publisher, sampler)
// Needs ffmpeg + ffprobe on the host (brew install ffmpeg): they play the role of the phone by
// publishing a test video to MediaMTX over RTSP. The real browser/phone path (WebRTC/WHIP) is
// checked by hand once (see docs/services/streaming.md → "How to test it by hand").
// Exit code 1 = at least one check failed.
import { spawn } from 'node:child_process';
import { frameSchema, sessionSchema, streamStatusSchema } from '@blindassist/shared';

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

/**
 * P3-T03: the API's ffmpeg sampler (D-037, D-041). A slideshow of vision fixtures plays the role of
 * the phone: sign in English, sign in French, a bus, a flower — 5 s each. The sampler must open a
 * session, store frames that went through vision (OCR + objects), and close the session when the
 * publisher stops.
 */
async function sectionSampler() {
  console.log('== sampler ==');
  const fixtures = ['sharp_text_en', 'sharp_text_fr', 'bus', 'flower'];
  const dir = new URL('../../services/vision/fixtures/', import.meta.url).pathname;

  // 1. Nothing publishes yet (an earlier section's publisher may need a moment to be noticed).
  const before = await waitStatus((s) => s.state !== 'live', 15);
  check(
    before.state !== 'live' && before.session_id === null,
    `GET /api/stream before publishing → schema-valid, not live (${before.state})`,
  );

  // 2. Publish the slideshow. Each picture is a still image looped for 5 s at 15 fps, scaled and
  //    padded to the phone's 640×480, then the four are joined one after another (concat).
  const input = [];
  const filters = [];
  fixtures.forEach((name, i) => {
    input.push('-re', '-loop', '1', '-framerate', '15', '-t', '5', '-i', `${dir}${name}.jpg`);
    filters.push(
      `[${i}:v]scale=640:480:force_original_aspect_ratio=decrease,` +
        `pad=640:480:(ow-iw)/2:(oh-ih)/2,setsar=1[v${i}]`,
    );
  });
  const join = `${fixtures.map((_, i) => `[v${i}]`).join('')}concat=n=${fixtures.length}:v=1[out]`;
  input.push('-filter_complex', [...filters, join].join(';'), '-map', '[out]');
  const startCounts = before.counts;
  const publisher = startPublisher(rtspUrl('live'), input);

  let sessionId = null;
  try {
    // 3. The sampler connects within its 2 s retry and frames start being stored.
    const live = await waitStatus(
      (s) => s.state === 'live' && s.counts.stored - startCounts.stored >= 2,
      30,
    );
    sessionId = live.session_id;
    check(live.state === 'live', `sampler goes live while publishing (${live.state})`);
    check(sessionId !== null, `a session is opened for the connection (id ${sessionId})`);

    // Let the slideshow finish so every picture had its turn (20 s in total).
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

const SECTIONS = {
  mediamtx: sectionMediamtx,
  publisher: sectionPublisher,
  sampler: sectionSampler,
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

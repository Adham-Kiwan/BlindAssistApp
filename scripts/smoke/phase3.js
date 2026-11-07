// Phase 3 smoke check, run on the host against the running containers:
//   node scripts/smoke/phase3.js [section]      (sections: mediamtx, publisher)
// Needs ffmpeg + ffprobe on the host (brew install ffmpeg): they play the role of the phone by
// publishing a test video to MediaMTX over RTSP. The real browser/phone path (WebRTC/WHIP) is
// checked by hand once (see docs/services/streaming.md → "How to test it by hand").
// Exit code 1 = at least one check failed.
import { spawn } from 'node:child_process';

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

const SECTIONS = { mediamtx: sectionMediamtx, publisher: sectionPublisher };

const wanted = process.argv[2] ? [process.argv[2]] : Object.keys(SECTIONS);
for (const name of wanted) {
  if (!SECTIONS[name]) {
    console.error(`unknown section "${name}" (known: ${Object.keys(SECTIONS).join(', ')})`);
    process.exit(2);
  }
  await SECTIONS[name]();
}
process.exit(failed ? 1 : 0);

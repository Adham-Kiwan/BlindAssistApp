// Helpers shared by the Phase 3 smoke check (scripts/smoke/phase3.js) and the load measurement
// (scripts/measure/stream-load.js, P3-T06). Moved out of phase3.js unchanged so both scripts start,
// stop and watch the stream the same way. Needs ffmpeg on the host (brew install ffmpeg).
import { spawn } from 'node:child_process';
import { streamStatusSchema, wsMessageSchema } from '@blindassist/shared';

// Publisher credentials live in .env (D-036). Node ≥ 20.12 can load a .env file by itself.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url).pathname);
} catch {
  // no .env yet: fall back to the .env.example defaults below
}
export const PUBLISH_USER = process.env.PUBLISH_USER ?? 'phone';
export const PUBLISH_PASS = process.env.PUBLISH_PASS ?? 'change-me';
export const MEDIAMTX_HOST = process.env.MEDIAMTX_HOST ?? 'localhost';
export const RTSP = `rtsp://${MEDIAMTX_HOST}:8554`;
export const WEBRTC = `http://${MEDIAMTX_HOST}:8889`;
export const API = process.env.API_URL ?? 'http://localhost:3000';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `rtsp://user:pass@host:8554/<path>`, or without credentials when `user` is null. */
export function rtspUrl(path, user = PUBLISH_USER, pass = PUBLISH_PASS) {
  const auth = user === null ? '' : `${encodeURIComponent(user)}:${encodeURIComponent(pass)}@`;
  return `rtsp://${auth}${MEDIAMTX_HOST}:8554/${path}`;
}

/** Run ffprobe over RTSP and return what it printed ('' when the stream cannot be read). */
function runFfprobe(probeArgs, url, killAfterMs) {
  return new Promise((resolve) => {
    const args = ['-v', 'error', '-rtsp_transport', 'tcp', ...probeArgs, '-of', 'csv=p=0', url];
    const child = spawn('ffprobe', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), killAfterMs);
    child.on('exit', () => {
      clearTimeout(timer);
      resolve(out.trim());
    });
  });
}

/** Run ffprobe on a stream; returns "codec,width,height" or '' when the stream cannot be read. */
export function probe(url) {
  const args = ['-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height'];
  return runFfprobe(args, url, 8000);
}

/** The kinds of track in a stream, like ['video'] or ['video', 'audio']; [] if it cannot be read. */
export async function streamKinds(url) {
  const out = await runFfprobe(['-show_entries', 'stream=codec_type'], url, 8000);
  return out === '' ? [] : out.split('\n').map((line) => line.trim().replace(/,$/, ''));
}

/** Count the video frames in `seconds` of stream time and return frames per second (0 if none). */
export async function measureFps(url, seconds) {
  const args = ['-select_streams', 'v:0', '-count_packets'];
  args.push('-read_intervals', `%+${seconds}`, '-show_entries', 'stream=nb_read_packets');
  const out = await runFfprobe(args, url, (seconds + 10) * 1000);
  return (Number.parseInt(out, 10) || 0) / seconds;
}

/**
 * Start ffmpeg publishing to MediaMTX over RTSP (this is what the phone does, minus WebRTC).
 * `input` = ffmpeg input arguments; the default is a moving test pattern.
 * @returns {{ child: import('node:child_process').ChildProcess, stderr: () => string, done: Promise<number|null> }}
 */
export function startPublisher(
  url,
  input = ['-re', '-f', 'lavfi', '-i', 'testsrc=size=640x480:rate=15'],
) {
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
export async function stopPublisher(publisher) {
  publisher.child.kill('SIGINT');
  await Promise.race([publisher.done, sleep(3000)]);
  publisher.child.kill('SIGKILL');
}

/** GET /api/stream, validated with the shared schema (throws if the API sends a wrong shape). */
export async function streamStatus() {
  return streamStatusSchema.parse(await (await fetch(`${API}/api/stream`)).json());
}

/** Poll GET /api/stream until `test(status)` is true or `seconds` run out; returns the last status. */
export async function waitStatus(test, seconds) {
  let status = await streamStatus();
  for (let i = 0; i < seconds && !test(status); i++) {
    await sleep(1000);
    status = await streamStatus();
  }
  return status;
}

/** Folder of the vision fixtures (the pictures the smoke checks stream or upload). */
export const FIXTURES_DIR = new URL('../../services/vision/fixtures/', import.meta.url).pathname;

/**
 * ffmpeg input arguments for a slideshow: 12 s of plain grey, then each fixture as a still image
 * looped for 5 s at 15 fps, scaled and padded to the phone's 640×480, all joined one after another
 * (concat). The grey lead-in gives the sampler time to connect (its retry wait can be 10 s, D-042);
 * vision rejects grey frames (no contrast), so they never become stored frames.
 * @param {string[]} fixtures  fixture names without `.jpg`
 * @param {string} dir  folder of the pictures (the demo slideshow uses the evaluation frames, P10-T06)
 */
export function slideshowInput(fixtures, dir = FIXTURES_DIR) {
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
      `${dir}${name}.jpg`,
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

/** POST /api/stream/settings; returns { status, body }. */
export async function postSettings(body) {
  const response = await fetch(`${API}/api/stream/settings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

/** Frames that are neither finished nor thrown away: one in ingest + one in the slot at most. */
export const outstanding = (s) =>
  s.counts.received -
  s.counts.dropped_busy -
  s.counts.stored -
  s.counts.dropped -
  s.counts.already_stored -
  s.counts.errors;

/** Offline and every received frame has an outcome (the last ingest may finish after ffmpeg ends). */
export const offlineAndSettled = (s) => s.state === 'offline' && outstanding(s) === 0;

/** A rotating sign: every frame looks new to dedupe and has text, so vision runs OCR on each one. */
export function rotatingSignInput(seconds) {
  const dir = new URL('../../services/vision/fixtures/', import.meta.url).pathname;
  // prettier-ignore
  return [
    '-re', '-loop', '1', '-framerate', '15', '-t', String(seconds), '-i', `${dir}sharp_text_en.jpg`,
    '-vf', 'scale=640:480:force_original_aspect_ratio=decrease,pad=640:480:(ow-iw)/2:(oh-ih)/2,' +
      'rotate=t*0.8:fillcolor=white',
  ];
}

/**
 * Open a WebSocket to the API's /ws (Node 22 has a built-in WebSocket client) and record every
 * message. `messages` = parsed messages; `invalid` = messages that failed wsMessageSchema.
 */
export function openEvents(path = '/ws') {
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
export async function waitMessage(client, test, seconds, from = 0) {
  for (let waited = 0; waited <= seconds * 1000; waited += 200) {
    const found = client.messages.slice(from).find(test);
    if (found) return found;
    await sleep(200);
  }
  return null;
}

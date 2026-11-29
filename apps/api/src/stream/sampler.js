import { spawn } from 'node:child_process';
import { config } from '../config.js';
import { createSession, endSession } from '../db/sessionsRepo.js';
import { events } from '../events/bus.js';
import { ingestFrame } from '../ingest/ingestFrame.js';
import { ffmpegArgs } from './ffmpegArgs.js';
import { createJpegSplitter } from './jpegSplitter.js';

// P3-T03/P3-T04 (D-037, D-038, D-041, D-042): the live stream sampler. It runs ffmpeg against
// MediaMTX's RTSP output, cuts ffmpeg's stdout into JPEGs and sends each one through ingestFrame() —
// the same path an uploaded frame takes. See docs/services/streaming.md → "The frame sampler".
//
// One ffmpeg run = one "connection". ffmpeg exiting means the stream is offline (nobody publishes,
// or the publisher went away); we then wait (2 s, 4 s, 8 s, then 10 s max) and start ffmpeg again,
// forever. Changing the settings (fps / eco) restarts ffmpeg at once and keeps the same session.

const STREAM_URL = `${config.MEDIAMTX_RTSP_URL}/live`; // the only path MediaMTX serves (D-035)
const ECO_FPS = 0.33; // eco mode: one frame every ~3 s instead of every second (D-038)
const RETRY_MIN_MS = 2000; // first wait after a failed or dropped connection
const RETRY_MAX_MS = 10000; // the wait never grows past this, so a returning phone is seen within ~10 s

/** Runtime settings (POST /api/stream/settings). In memory only: an API restart goes back to .env. */
const settings = { fps: config.SAMPLE_FPS, eco: config.ECO_MODE };

/** Counters since the API started, plus the state of the current connection. */
const status = {
  state: /** @type {'offline'|'connecting'|'live'} */ ('offline'),
  connectedAt: /** @type {Date|null} */ (null),
  lastFrameAt: /** @type {Date|null} */ (null),
  counts: { received: 0, stored: 0, dropped: 0, already_stored: 0, dropped_busy: 0, errors: 0 },
  lastError: /** @type {string|null} */ (null),
};

/** How many ffmpeg runs in a row ended without giving a single frame (drives the backoff). */
let failedRuns = 0;
/** The wait before the next ffmpeg start (shown in GET /api/stream as retry_delay_ms). */
let retryDelay = RETRY_MIN_MS;

/**
 * @typedef {{ jpeg: Buffer, capturedAt: Date }} Frame
 * @typedef {{
 *   child: import('node:child_process').ChildProcess | null,
 *   session: Promise<number> | null,   // a promise so two frames arriving together cannot create two sessions
 *   sessionId: number | null,
 *   gotFrame: boolean,                 // did this run give at least one JPEG? (resets the backoff)
 *   inFlight: Promise<void> | null,    // the ingest loop, while a frame is being analysed
 *   pending: Frame | null,             // the "latest frame" slot: the newest frame waiting for ingest
 *   restarting: boolean,               // ffmpeg was stopped on purpose to apply new settings
 * }} Connection
 */

/** The connection ffmpeg is serving right now (null while waiting to retry). @type {Connection|null} */
let current = null;

/** Start the sampler loop (called once, after the database migrations). */
export function startSampler() {
  runFfmpeg();
}

/** Frames per second ffmpeg is asked for: eco mode wins over the normal fps. */
function effectiveFps() {
  return settings.eco ? ECO_FPS : settings.fps;
}

/** What GET /api/stream returns (validated there with streamStatusSchema). */
export function getStreamStatus() {
  return {
    state: status.state,
    session_id: current?.sessionId ?? null,
    fps: effectiveFps(),
    eco: settings.eco,
    retry_delay_ms: retryDelay,
    connected_at: status.connectedAt?.toISOString() ?? null,
    last_frame_at: status.lastFrameAt?.toISOString() ?? null,
    counts: { ...status.counts },
    last_error: status.lastError,
  };
}

/**
 * Tell listeners (the WebSocket at /ws, P3-T05, D-043) that the status changed. Called after every
 * change, so the dashboard gets the same object as GET /api/stream without polling.
 */
function notify() {
  events.emit('stream_status', getStreamStatus());
}

/**
 * Apply new settings (already validated with streamSettingsSchema). ffmpeg's fps is fixed on its
 * command line, so a running ffmpeg is stopped and started again with the new value. While we are
 * waiting to retry there is no ffmpeg: the next start simply uses the new value.
 * @param {{ fps?: number, eco?: boolean }} next
 */
export function updateSettings(next) {
  if (next.fps !== undefined) settings.fps = next.fps;
  if (next.eco !== undefined) settings.eco = next.eco;
  if (current?.child && !current.restarting) {
    current.restarting = true;
    current.child.kill('SIGTERM');
    console.log(
      `stream: restarting ffmpeg at ${effectiveFps()} fps${settings.eco ? ' (eco)' : ''}`,
    );
  }
  notify();
  return getStreamStatus();
}

/**
 * Start one ffmpeg run. After a settings restart, `previous` is the connection that was just stopped:
 * the new run continues its session, so changing eco mode does not split a walk in two.
 * @param {Connection|null} previous
 */
function runFfmpeg(previous = null) {
  /** @type {Connection} */
  const connection = {
    child: null,
    session: previous?.session ?? null,
    sessionId: previous?.sessionId ?? null,
    gotFrame: false,
    inFlight: null,
    pending: null,
    restarting: false,
  };
  current = connection;
  status.state = 'connecting';
  status.connectedAt = null;
  notify();

  const child = spawn('ffmpeg', ffmpegArgs(STREAM_URL, effectiveFps()), {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  connection.child = child;
  let stderrTail = ''; // last few hundred characters, enough to explain why ffmpeg stopped
  child.stderr.on('data', (chunk) => (stderrTail = (stderrTail + chunk).slice(-500)));
  child.stdout.on(
    'data',
    createJpegSplitter((jpeg) => onJpeg(connection, jpeg)),
  );

  // 'error' = ffmpeg could not even start (e.g. not installed); 'close' = it ran and stopped.
  // Either way the connection is over; `finished` makes sure we only handle that once.
  let finished = false;
  const finish = (reason) => {
    if (finished) return;
    finished = true;
    onConnectionEnd(connection, reason);
  };
  child.on('error', (error) => finish(`ffmpeg failed to start: ${error.message}`));
  child.on('close', () => finish(stderrTail.trim()));
}

/**
 * One JPEG from ffmpeg. Back-pressure with a "latest frame" slot (D-038): if a frame is already in
 * ingest, this one waits in the slot; if the slot was already taken, the older waiting frame is thrown
 * away (counted as dropped_busy). So at most two frames exist at once — one analysed, one waiting —
 * and the next frame analysed is always the newest one, never an old one from a queue.
 * @param {Connection} connection
 * @param {Buffer} jpeg
 */
function onJpeg(connection, jpeg) {
  const frame = { jpeg, capturedAt: new Date() };
  status.counts.received += 1;
  status.lastFrameAt = frame.capturedAt;
  connection.gotFrame = true;
  failedRuns = 0; // the stream works: the next retry (if it drops) starts again at 2 s
  retryDelay = RETRY_MIN_MS;
  if (status.state !== 'live') {
    status.state = 'live';
    status.connectedAt = frame.capturedAt;
    console.log('stream: live');
  }

  if (connection.inFlight) {
    if (connection.pending) status.counts.dropped_busy += 1; // replaced by a newer frame
    connection.pending = frame;
    notify();
    return;
  }
  notify();
  connection.inFlight = ingestLoop(connection, frame);
}

/**
 * Analyse `first`, then whatever frame is waiting in the slot, until the slot is empty.
 * @param {Connection} connection
 * @param {Frame} first
 */
async function ingestLoop(connection, first) {
  let frame = /** @type {Frame|null} */ (first);
  while (frame) {
    await ingestOne(connection, frame);
    frame = connection.pending;
    connection.pending = null;
  }
  connection.inFlight = null;
}

/**
 * Send one frame through ingest and count the outcome. Never throws: an error is counted and shown in
 * GET /api/stream, and the sampler keeps going with the next frame.
 * @param {Connection} connection
 * @param {Frame} frame
 */
async function ingestOne(connection, frame) {
  try {
    const sessionId = await sessionFor(connection);
    const result = await ingestFrame({
      sessionId,
      capturedAt: frame.capturedAt,
      image: frame.jpeg,
      mimeType: 'image/jpeg',
      checkHazards: true, // only the live stream may speak a warning (P8-T02, D-075)
    });
    status.counts[result.status] += 1; // 'stored' | 'dropped' | 'already_stored'
  } catch (error) {
    status.counts.errors += 1;
    status.lastError = error instanceof Error ? error.message : String(error);
    // 23503 = foreign key violation: the session was deleted under us (DELETE /api/data or
    // DELETE /api/sessions/:id while streaming). Forget it; the next frame opens a new session.
    if (error?.code === '23503') {
      connection.session = null;
      connection.sessionId = null;
    }
  }
  notify(); // a counter changed (stored / dropped / already_stored / errors)
}

/**
 * The session of this connection, created on its first frame (so failed retries leave no empty sessions).
 * @param {Connection} connection
 */
function sessionFor(connection) {
  if (!connection.session) {
    connection.session = createSession({ label: 'live stream', source: 'webrtc' }).then(
      (id) => {
        connection.sessionId = id;
        console.log(`stream: session ${id} opened`);
        return id;
      },
      (error) => {
        connection.session = null; // database hiccup: try again on the next frame
        throw error;
      },
    );
  }
  return connection.session;
}

/**
 * ffmpeg stopped. A frame still waiting in the slot is stale now (the stream is gone), so it is thrown
 * away; the frame already in ingest is allowed to finish first, so no frame is stored after its
 * session has ended.
 * - Stopped for new settings → start again right away, same session.
 * - Otherwise → close the session, go offline, retry after the backoff wait.
 * @param {Connection} connection
 * @param {string} reason
 */
async function onConnectionEnd(connection, reason) {
  if (connection.pending) {
    status.counts.dropped_busy += 1;
    connection.pending = null;
  }

  if (connection.restarting) {
    await connection.inFlight;
    runFfmpeg(connection);
    return;
  }

  const wasLive = status.state === 'live';
  current = null;
  status.state = 'offline';
  status.connectedAt = null;
  // "Not found" on every retry just means nobody is publishing; only log a stream that really dropped.
  if (wasLive) console.log(`stream: offline${reason ? ` (${reason})` : ''}`);
  notify(); // announce "offline" now, not after the last ingest below (which can take ~1 s)

  await connection.inFlight;
  if (connection.session) {
    try {
      const id = await connection.session;
      await endSession(id);
      console.log(`stream: session ${id} ended`);
    } catch (error) {
      status.lastError = `could not end session: ${error.message}`;
    }
  }

  // Backoff: 2 s after a live stream drops; each retry that gets no frame doubles the wait
  // (4 s, 8 s), capped at 10 s.
  if (!connection.gotFrame) failedRuns += 1;
  retryDelay = Math.min(RETRY_MIN_MS * 2 ** failedRuns, RETRY_MAX_MS);
  notify(); // the new retry_delay_ms
  setTimeout(runFfmpeg, retryDelay);
}

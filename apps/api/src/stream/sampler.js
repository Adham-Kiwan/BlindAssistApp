import { spawn } from 'node:child_process';
import { config } from '../config.js';
import { createSession, endSession } from '../db/sessionsRepo.js';
import { ingestFrame } from '../ingest/ingestFrame.js';
import { ffmpegArgs } from './ffmpegArgs.js';
import { createJpegSplitter } from './jpegSplitter.js';

// P3-T03 (D-037, D-041): the live stream sampler. It runs ffmpeg against MediaMTX's RTSP output,
// cuts ffmpeg's stdout into JPEGs and sends each one through ingestFrame() — the same path an
// uploaded frame takes. See docs/services/streaming.md → "The frame sampler" for the diagrams.
//
// One ffmpeg run = one "connection". ffmpeg exiting means the stream is offline (nobody publishes,
// or the publisher went away); we then wait RETRY_MS and start ffmpeg again, forever.

const STREAM_URL = `${config.MEDIAMTX_RTSP_URL}/live`; // the only path MediaMTX serves (D-035)
const RETRY_MS = 2000; // fixed for now; P3-T04 turns this into a 2 s → 10 s backoff (D-037)

/** Counters since the API started, plus the state of the current connection. */
const status = {
  state: /** @type {'offline'|'connecting'|'live'} */ ('offline'),
  connectedAt: /** @type {Date|null} */ (null),
  lastFrameAt: /** @type {Date|null} */ (null),
  counts: { received: 0, stored: 0, dropped: 0, already_stored: 0, dropped_busy: 0, errors: 0 },
  lastError: /** @type {string|null} */ (null),
};

/**
 * The connection ffmpeg is serving right now (null between runs).
 * `session` is a promise so two frames arriving together cannot create two sessions.
 * @type {{ session: Promise<number>|null, sessionId: number|null, busy: boolean } | null}
 */
let current = null;

/** Start the sampler loop (called once, after the database migrations). */
export function startSampler() {
  runFfmpeg();
}

/** What GET /api/stream returns (validated there with streamStatusSchema). */
export function getStreamStatus() {
  return {
    state: status.state,
    session_id: current?.sessionId ?? null,
    fps: config.SAMPLE_FPS,
    connected_at: status.connectedAt?.toISOString() ?? null,
    last_frame_at: status.lastFrameAt?.toISOString() ?? null,
    counts: { ...status.counts },
    last_error: status.lastError,
  };
}

function runFfmpeg() {
  const connection = { session: null, sessionId: null, busy: false };
  current = connection;
  status.state = 'connecting';
  status.connectedAt = null;

  const child = spawn('ffmpeg', ffmpegArgs(STREAM_URL, config.SAMPLE_FPS), {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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
 * One JPEG from ffmpeg. Only one frame is in ingest at a time: vision can need ~1 s per frame, so a
 * frame that arrives while the previous one is still being analysed is skipped (P3-T04 replaces this
 * with a "latest frame" slot, D-038).
 */
async function onJpeg(connection, jpeg) {
  const now = new Date();
  status.counts.received += 1;
  status.lastFrameAt = now;
  if (status.state !== 'live') {
    status.state = 'live';
    status.connectedAt = now;
    console.log('stream: live');
  }
  if (connection.busy) {
    status.counts.dropped_busy += 1;
    return;
  }

  connection.busy = true;
  try {
    const sessionId = await sessionFor(connection);
    const result = await ingestFrame({
      sessionId,
      capturedAt: now,
      image: jpeg,
      mimeType: 'image/jpeg',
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
  } finally {
    connection.busy = false;
  }
}

/** The session of this connection, created on its first frame (so failed retries leave no empty sessions). */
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

/** ffmpeg stopped: close the session (if one was opened), go offline, try again soon. */
async function onConnectionEnd(connection, reason) {
  const wasLive = status.state === 'live';
  current = null;
  status.state = 'offline';
  status.connectedAt = null;
  // "Not found" every 2 s just means nobody is publishing; only log a stream that really dropped.
  if (wasLive) console.log(`stream: offline${reason ? ` (${reason})` : ''}`);

  if (connection.session) {
    try {
      const id = await connection.session;
      await endSession(id);
      console.log(`stream: session ${id} ended`);
    } catch (error) {
      status.lastError = `could not end session: ${error.message}`;
    }
  }
  setTimeout(runFfmpeg, RETRY_MS);
}

// The sums behind the status panel (P5-T03, D-056). Plain functions with no React, so each one can
// be explained, and checked by the smoke script, on its own. Every time used here comes from the
// API's clock, so a wrong clock on the viewer's computer cannot change a result.

const FPS_WINDOW_MS = 10000; // long enough to hold about 3 frames in eco mode (0.33 fps)
const DELAY_FRAMES = 20; // about 20 s of stream at the normal 1 fps

/**
 * Update the list of recent frame arrivals with one `stream_status` message.
 * @param {{ received: number, at: number }[]} samples  oldest first
 * @param {import('@blindassist/shared').StreamStatus} status
 * @returns {{ received: number, at: number }[]}
 */
export function nextFpsSamples(samples, status) {
  if (status.state !== 'live' || status.last_frame_at === null) return [];
  const { received } = status.counts;
  const last = samples.at(-1);
  if (last && received < last.received) return []; // the counter went back: the API restarted
  // stream_status is also sent for other changes, such as a stored frame. Only an arrival counts.
  if (last && received === last.received) return samples;
  const at = Date.parse(status.last_frame_at);
  return [...samples, { received, at }].filter((sample) => at - sample.at <= FPS_WINDOW_MS);
}

/**
 * Frames that really arrived per second, or null with fewer than two arrivals to compare.
 * @param {{ received: number, at: number }[]} samples
 * @returns {number | null}
 */
export function measuredFps(samples) {
  if (samples.length < 2) return null;
  const first = samples[0];
  const last = samples.at(-1);
  return ((last.received - first.received) * 1000) / (last.at - first.at);
}

/**
 * Median time from capture to stored, for the newest frames of one session. Other sessions are left
 * out because an upload can carry a `captured_at` from long ago. The median is used because one slow
 * OCR run would pull an average up.
 * @param {{ session_id: number, captured_at: string, stored_at: string }[]} frames  newest first
 * @param {number | null} sessionId
 * @returns {number | null} milliseconds
 */
export function medianDelayMs(frames, sessionId) {
  const delays = frames
    .filter((frame) => frame.session_id === sessionId)
    .slice(0, DELAY_FRAMES)
    .map((frame) => Date.parse(frame.stored_at) - Date.parse(frame.captured_at))
    .sort((a, b) => a - b);
  if (delays.length === 0) return null;
  const middle = Math.floor(delays.length / 2);
  return delays.length % 2 === 1 ? delays[middle] : (delays[middle - 1] + delays[middle]) / 2;
}

/**
 * Frames in the database now, from the per-session counts of GET /api/sessions.
 * @param {{ frame_count: number }[]} sessions
 * @returns {number}
 */
export function totalStoredFrames(sessions) {
  return sessions.reduce((total, session) => total + session.frame_count, 0);
}

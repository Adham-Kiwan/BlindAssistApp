// Keeps the phone's video flowing to MediaMTX: opens the camera, publishes, and reconnects when the
// connection is lost, until the user taps Stop (P4-T05, D-051). No React in this file.
import { openRearCamera } from './camera';
import { publishWhip } from './whip';

// Same waits as the server's sampler (D-042): quick first, then at most 10 s between tries.
const RETRY_WAITS_MS = [2000, 4000, 8000, 10000];
// A connection that is not "connected" for this long is treated as lost. Covers both a dropped
// connection and one that never came up (WebRTC itself can take about 30 s to say "failed").
const NOT_CONNECTED_LIMIT_MS = 8000;

/**
 * @param {{ settings: import('./settings').Settings,
 *           onStatus: (status: { running: boolean, text: string }) => void }} options
 * @returns {{ start: () => void, stop: () => void, pause: () => void, resume: () => void }}
 */
export function createPublisher({ settings, onStatus }) {
  const whipUrl = `http://${settings.address}:8889/live/whip`;

  let running = false;
  let paused = false; // the app is in the background (D-052)
  // Every connection try gets a new number. A stale event or a late result carries an old number,
  // so it can be recognised and ignored. Tapping Stop also moves the number on.
  let currentTry = 0;
  let failures = 0; // tries that failed in a row; picks the retry wait
  let camera = null;
  let connection = null; // what publishWhip returned; null until MediaMTX has answered
  let isConnected = false;
  let retryTimer = null;
  let notConnectedTimer = null;

  function report(text) {
    onStatus({ running, text });
  }

  function clearTimers() {
    clearTimeout(retryTimer);
    clearTimeout(notConnectedTimer);
    retryTimer = null;
    notConnectedTimer = null;
  }

  /** Close the current connection. Not awaited: it has its own timeout and must not block anyone. */
  function closeConnection() {
    connection?.stop();
    connection = null;
  }

  function releaseCamera() {
    camera?.release();
    camera = null;
  }

  function scheduleRetry() {
    const wait = RETRY_WAITS_MS[Math.min(failures, RETRY_WAITS_MS.length - 1)];
    failures += 1;
    report(`reconnecting (try ${failures}, next in ${wait / 1000} s)`);
    retryTimer = setTimeout(connect, wait);
  }

  /** The connection with this number is gone: drop it and try again after a wait. */
  function connectionLost(tryNumber) {
    if (!running || tryNumber !== currentTry) return;
    currentTry += 1; // anything the old connection still reports is now ignored
    clearTimers();
    closeConnection();
    scheduleRetry();
  }

  function startNotConnectedTimer(tryNumber) {
    clearTimeout(notConnectedTimer);
    notConnectedTimer = setTimeout(() => connectionLost(tryNumber), NOT_CONNECTED_LIMIT_MS);
  }

  function onConnectionState(tryNumber, state) {
    if (!running || tryNumber !== currentTry) return;
    if (state === 'connected') {
      clearTimeout(notConnectedTimer);
      notConnectedTimer = null;
      isConnected = true;
      failures = 0;
      report('live');
      return;
    }
    isConnected = false;
    // Before MediaMTX answers, the offer has its own time limits in whip.js.
    if (connection === null) return;
    if (state === 'failed' || state === 'closed') {
      connectionLost(tryNumber);
      return;
    }
    report('connecting');
    // "disconnected" often heals by itself, so it gets the same grace period.
    if (notConnectedTimer === null) startNotConnectedTimer(tryNumber);
  }

  /** The stream cannot recover by itself (wrong password, no camera): stop and say why. */
  function giveUp(error) {
    running = false;
    currentTry += 1;
    clearTimers();
    closeConnection();
    releaseCamera();
    report(`error: ${error.message}`);
  }

  /** One connection try. Every `await` can outlast a Stop, so the try number is re-checked after it. */
  async function connect() {
    retryTimer = null;
    currentTry += 1;
    const tryNumber = currentTry;
    const stillWanted = () => running && tryNumber === currentTry;
    isConnected = false;
    try {
      // The same camera is reused across reconnects; it is reopened only if iOS has ended it.
      if (camera === null || camera.getVideoTracks()[0].readyState === 'ended') {
        report('opening camera');
        const opened = await openRearCamera();
        if (!stillWanted()) {
          opened.release();
          return;
        }
        releaseCamera();
        camera = opened;
      }
      report('connecting');
      const published = await publishWhip({
        whipUrl,
        user: settings.user,
        password: settings.password,
        track: camera.getVideoTracks()[0],
        onConnectionState: (state) => onConnectionState(tryNumber, state),
      });
      if (!stillWanted()) {
        published.stop(); // Stop was tapped while this try was running
        return;
      }
      connection = published;
      if (!isConnected) startNotConnectedTimer(tryNumber);
    } catch (error) {
      if (!stillWanted()) return;
      if (error.retryable === false) giveUp(error);
      else scheduleRetry();
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      paused = false;
      failures = 0;
      connect();
    },
    stop() {
      if (!running) return;
      running = false;
      paused = false;
      currentTry += 1; // a try still in flight will see this and clean up after itself
      clearTimers();
      closeConnection();
      releaseCamera();
      report('stopped');
    },
    /**
     * The app went to the background. Video on the old connection does not come back afterwards even
     * though the connection reports "connected" (measured, D-052), so end it now and start clean.
     */
    pause() {
      if (!running || paused) return;
      paused = true;
      currentTry += 1;
      clearTimers();
      closeConnection();
      releaseCamera();
      report('paused (app in background)');
    },
    /** The app is on screen again: new camera, new connection, no waiting. */
    resume() {
      if (!running || !paused) return;
      paused = false;
      failures = 0;
      connect();
    },
  };
}

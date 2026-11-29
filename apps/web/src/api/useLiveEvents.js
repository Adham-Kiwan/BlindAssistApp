import { useEffect, useState } from 'react';
import { wsMessageSchema } from '@blindassist/shared';
import { measuredFps, nextFpsSamples } from './liveStats.js';

// The dashboard's live connection to the API (P5-T01, D-043, D-054). The API pushes four kinds of
// message over /ws: `stream_status` (once on connect, then on every change), `frame_stored`,
// `qa_answered` (P6-T10: the assistant answered a question) and `alert` (P8-T03: a warning).

const RECENT_FRAMES_KEPT = 100; // enough for a screen of rows; the page must not grow forever
const FIRST_RETRY_MS = 2000;
const MAX_RETRY_MS = 10000; // 2 → 4 → 8 → 10 s, the same wait as the sampler and the phone

/** ws://<the page's own address>/ws. Vite forwards it to the API. */
function socketUrl() {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/ws`;
}

/** Turn the socket's text into a checked message, or null when it is not a valid one. */
function parseMessage(text) {
  try {
    return wsMessageSchema.parse(JSON.parse(text));
  } catch (error) {
    console.error('ws: message ignored', error);
    return null;
  }
}

/**
 * Keep a WebSocket open for as long as the component is on the page.
 * @returns {{
 *   connection: 'connecting'|'connected'|'reconnecting',
 *   streamStatus: import('@blindassist/shared').StreamStatus | null,
 *   recentFrames: (import('@blindassist/shared').FrameStored & { stored_at: string })[],
 *   fps: number | null,
 *   latestQaId: number | undefined,
 *   latestAlertAt: string | undefined,
 * }} recentFrames is newest first; `stored_at` is when the API announced the frame. Frames sent while
 * the socket was down are not replayed (D-043). `fps` is measured, null until two frames arrived.
 * `latestQaId` = id of the newest answer announced since the page opened (the history reloads on it).
 * `latestAlertAt` = when the newest warning was sent (the Warnings panel reloads on it).
 */
export function useLiveEvents() {
  const [connection, setConnection] = useState('connecting');
  const [streamStatus, setStreamStatus] = useState(null);
  const [recentFrames, setRecentFrames] = useState([]);
  const [fpsSamples, setFpsSamples] = useState([]);
  const [latestQaId, setLatestQaId] = useState(undefined);
  const [latestAlertAt, setLatestAlertAt] = useState(undefined);

  useEffect(() => {
    let socket;
    let retryTimer;
    let retryMs = FIRST_RETRY_MS;
    let stopped = false; // set when the component leaves the page: no more retries

    function open() {
      socket = new WebSocket(socketUrl());
      socket.onopen = () => {
        retryMs = FIRST_RETRY_MS;
        setConnection('connected');
      };
      socket.onmessage = (event) => {
        const message = parseMessage(event.data);
        if (message?.type === 'stream_status') {
          setStreamStatus(message.data);
          setFpsSamples((samples) => nextFpsSamples(samples, message.data));
        }
        if (message?.type === 'frame_stored') {
          const frame = { ...message.data, stored_at: message.at };
          // The function form always starts from the latest list, so a burst of frames loses none.
          setRecentFrames((frames) => [frame, ...frames].slice(0, RECENT_FRAMES_KEPT));
        }
        if (message?.type === 'qa_answered') setLatestQaId(message.data.id);
        if (message?.type === 'alert') setLatestAlertAt(message.at);
      };
      // A failed attempt also ends in `close`, so this one place handles drops and refused retries.
      socket.onclose = () => {
        if (stopped) return;
        setConnection('reconnecting');
        retryTimer = setTimeout(open, retryMs);
        retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
      };
    }

    open();
    // React's StrictMode mounts twice in development, so this must leave nothing running.
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      socket.close();
    };
  }, []);

  return {
    connection,
    streamStatus,
    recentFrames,
    fps: measuredFps(fpsSamples),
    latestQaId,
    latestAlertAt,
  };
}

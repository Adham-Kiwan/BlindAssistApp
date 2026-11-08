import { useEffect, useState } from 'react';
import { startWhep } from './whep.js';

const FIRST_RETRY_MS = 2000;
const MAX_RETRY_MS = 10000; // 2 → 4 → 8 → 10 s, the same wait as the sampler and the phone
const CONNECT_LIMIT_MS = 8000; // not connected for this long = start again (D-051)

/**
 * Keep the video connection open while the stream is live (P5-T02, D-055).
 * @param {'offline'|'connecting'|'live'|'unknown'} streamState
 * @returns {{
 *   phase: 'waiting'|'connecting'|'playing'|'retrying',
 *   stream: MediaStream | null,
 *   error: string | null,
 * }}
 */
export function useWhepPlayer(streamState) {
  const [wanted, setWanted] = useState(false);
  const [phase, setPhase] = useState('waiting');
  const [stream, setStream] = useState(null);
  const [error, setError] = useState(null);

  // Only `live` and `offline` change anything. `connecting` repeats on every sampler retry while
  // nobody streams, and `unknown` only means the API socket is down: the video does not need the API.
  useEffect(() => {
    if (streamState === 'live') setWanted(true);
    if (streamState === 'offline') setWanted(false);
  }, [streamState]);

  useEffect(() => {
    if (!wanted) return undefined;

    let session = null;
    let retryTimer;
    let healthTimer = null;
    let retryMs = FIRST_RETRY_MS;
    let stopped = false; // set by the cleanup below: no more attempts

    function clearHealthTimer() {
      clearTimeout(healthTimer);
      healthTimer = null;
    }

    function retryLater(reason) {
      if (stopped) return;
      clearHealthTimer();
      session?.stop();
      session = null;
      setStream(null);
      setPhase('retrying');
      setError(reason);
      retryTimer = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    }

    function startHealthTimer() {
      if (healthTimer !== null) return;
      healthTimer = setTimeout(() => retryLater('no video connection for 8 s'), CONNECT_LIMIT_MS);
    }

    async function connect() {
      let connected = false;

      function onState(state) {
        if (state === 'connected') {
          connected = true;
          clearHealthTimer();
          retryMs = FIRST_RETRY_MS;
          setPhase('playing');
          setError(null);
        }
        // `disconnected` can repair itself, so it gets the same 8 s as a first connection.
        if (state === 'disconnected') startHealthTimer();
        if (state === 'failed') retryLater('the video connection failed');
      }

      try {
        const started = await startWhep({ onStream: setStream, onState });
        // The stream may have ended during the POST. Nobody else would close this connection.
        if (stopped) {
          started.stop();
          return;
        }
        session = started;
        if (!connected) startHealthTimer();
      } catch (failure) {
        retryLater(failure.message);
      }
    }

    setPhase('connecting');
    connect();

    // React's StrictMode mounts twice in development, so this must leave nothing running.
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      clearHealthTimer();
      session?.stop();
      setStream(null);
      setPhase('waiting');
      setError(null);
    };
  }, [wanted]);

  return { phase, stream, error };
}

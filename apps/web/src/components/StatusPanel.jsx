import { useEffect, useState } from 'react';
import { providerStatusSchema, sessionSchema } from '@blindassist/shared';
import { apiGet } from '../api/client.js';
import { medianDelayMs, totalStoredFrames } from '../api/liveStats.js';
import Panel from './Panel.jsx';

const NOTHING = '—'; // shown instead of a number that is unknown or out of date
const RELOAD_SESSIONS_MS = 10000; // retention and deletes change the total without sending an event
const sessionListSchema = sessionSchema.array();

/**
 * Load one API value while the socket is up.
 * @param {string} path
 * @param {{ parse: (value: unknown) => any }} schema
 * @param {boolean} active  false = do not load (the socket is down)
 * @param {number | undefined} reloadKey  a new value loads again at once
 * @param {number} [everyMs]  also load again on this timer
 */
function useLoadedValue(path, schema, active, reloadKey, everyMs) {
  const [value, setValue] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!active) return undefined;
    let current = true; // a reply that arrives after a newer request started is ignored
    function load() {
      apiGet(path, schema)
        .then((reply) => {
          if (!current) return;
          setValue(reply);
          setError(null);
        })
        .catch((failure) => {
          if (!current) return;
          setValue(null); // an old number must not stay on screen as if it were current
          setError(failure.message);
        });
    }
    load();
    const timer = everyMs ? setInterval(load, everyMs) : undefined;
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [path, schema, active, reloadKey, everyMs]);

  return { value, error };
}

/**
 * The status box: stream state, measured fps, frames stored, pipeline delay and AI provider (D-056).
 * While the socket is down every measurement shows "—" (same rule as the stream state, D-054).
 * @param {{
 *   connection: string,
 *   streamState: string,
 *   streamStatus: import('@blindassist/shared').StreamStatus | null,
 *   recentFrames: { frame_id: number, session_id: number, captured_at: string, stored_at: string }[],
 *   fps: number | null,
 * }} props
 */
export default function StatusPanel({ connection, streamState, streamStatus, recentFrames, fps }) {
  const online = connection === 'connected';
  const live = streamState === 'live';
  // Reloaded on each stored frame as well as on the timer, so the total follows the stream.
  const sessions = useLoadedValue(
    '/api/sessions',
    sessionListSchema,
    online,
    recentFrames[0]?.frame_id,
    RELOAD_SESSIONS_MS,
  );
  // Only .env sets it, so it can only change with an API restart, which also drops the socket.
  const provider = useLoadedValue('/api/provider', providerStatusSchema, online);

  const delay = live ? medianDelayMs(recentFrames, streamStatus.session_id) : null;
  const sessionList = online ? sessions.value : null;
  const rows = [
    ['stream', 'Stream', streamState],
    [
      'fps',
      'Frames per second',
      live && fps !== null ? `${fps.toFixed(2)} (requested ${streamStatus.fps})` : NOTHING,
    ],
    ['frames', 'Frames stored', sessionList ? totalStoredFrames(sessionList) : NOTHING],
    ['sessions', 'Saved sessions', sessionList ? sessionList.length : NOTHING],
    ['delay', 'Pipeline delay', delay !== null ? `${Math.round(delay)} ms` : NOTHING],
    ['provider', 'AI provider', online && provider.value ? provider.value.provider : NOTHING],
  ];

  return (
    <Panel title="Status">
      <dl className="status-list">
        {rows.map(([id, label, value]) => (
          <div key={id}>
            <dt>{label}</dt>
            <dd data-metric={id}>{value}</dd>
          </div>
        ))}
      </dl>
      {online && sessions.error && <p role="alert">Could not load sessions: {sessions.error}</p>}
      {online && provider.error && <p role="alert">Could not load provider: {provider.error}</p>}
    </Panel>
  );
}

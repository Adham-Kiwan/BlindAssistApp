import { providerStatusSchema, sessionSchema } from '@blindassist/shared';
import { medianDelayMs, totalStoredFrames } from '../api/liveStats.js';
import { useLoadedValue } from '../api/useLoadedValue.js';
import Panel from './Panel.jsx';

const NOTHING = '—'; // shown instead of a number that is unknown or out of date
const RELOAD_SESSIONS_MS = 10000; // retention and deletes change the total without sending an event
const sessionListSchema = sessionSchema.array();

/**
 * The status box: stream state, measured fps, frames stored, pipeline delay and AI provider (D-056).
 * While the socket is down every measurement shows "—" (same rule as the stream state, D-054).
 * @param {{
 *   connection: string,
 *   streamState: string,
 *   streamStatus: import('@blindassist/shared').StreamStatus | null,
 *   recentFrames: { frame_id: number, session_id: number, captured_at: string, stored_at: string }[],
 *   fps: number | null,
 *   dataVersion: number,
 * }} props
 */
export default function StatusPanel({
  connection,
  streamState,
  streamStatus,
  recentFrames,
  fps,
  dataVersion,
}) {
  const online = connection === 'connected';
  const live = streamState === 'live';
  // Reloaded on each stored frame and after a delete on this page, as well as on the timer, so the
  // total follows the stream and never contradicts a "deleted" message next to it (D-059).
  const sessions = useLoadedValue(
    '/api/sessions',
    sessionListSchema,
    online,
    `${recentFrames[0]?.frame_id}:${dataVersion}`,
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

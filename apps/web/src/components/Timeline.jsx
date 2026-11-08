import { searchResultSchema } from '@blindassist/shared';
import { useLoadedValue } from '../api/useLoadedValue.js';
import FrameRow from './FrameRow.jsx';
import Panel from './Panel.jsx';

const NEWEST_FRAMES = '/api/search/time?limit=50';
const RELOAD_MS = 10000; // retention and deletes change the list without sending an event

/**
 * The stored frames, newest first (P5-T04, D-057). The list is always the API's reply; the socket
 * only says when to ask again. Missed events are not replayed, so connecting again also reloads.
 * @param {{ connection: string, latestFrameId: number | undefined }} props
 */
export default function Timeline({ connection, latestFrameId }) {
  const online = connection === 'connected';
  const { value, error } = useLoadedValue(
    NEWEST_FRAMES,
    searchResultSchema,
    online,
    latestFrameId,
    RELOAD_MS,
  );
  const frames = value?.results;

  return (
    <Panel title="Timeline">
      {/* Unlike a measurement, a row describes the past, so it stays and carries this warning. */}
      {!online && (
        <p className="timeline-note" role="status">
          Not connected. These frames may be out of date; the list reloads when the connection
          returns.
        </p>
      )}
      {online && error && <p role="alert">Could not load frames: {error}</p>}
      {online && !error && !frames && <p>Loading frames…</p>}
      {frames?.length === 0 && <p>No frames stored yet.</p>}
      {frames?.length > 0 && (
        // tabIndex: the list scrolls on its own, so a keyboard must be able to reach it.
        <ol className="timeline" tabIndex={0} aria-label="Stored frames, newest first">
          {frames.map((frame) => (
            <FrameRow key={frame.id} frame={frame} />
          ))}
        </ol>
      )}
    </Panel>
  );
}

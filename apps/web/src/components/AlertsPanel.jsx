import { recentAlertsResponseSchema } from '@blindassist/shared';
import { useLoadedValue } from '../api/useLoadedValue.js';
import EvidenceThumb from './EvidenceThumb.jsx';
import Panel from './Panel.jsx';

const RECENT_ALERTS = '/api/alerts/recent';
const RELOAD_MS = 30000; // the list is in the API's memory; a restart empties it without an event

/** Plain words for each kind, as the helper would say them. */
const KIND_LABELS = {
  test: 'Test',
  closed_door: 'Closed door',
  stairs: 'Stairs',
  obstacle: 'Obstacle',
};

/**
 * True when the list's newest warning is the one the socket just announced. The list stamps `at`
 * when the alert is recorded and the socket stamps its own `at` a few milliseconds later, so the
 * two are compared with a little slack instead of exactly.
 * @param {string} listAt
 * @param {string | undefined} socketAt
 */
function justArrived(listAt, socketAt) {
  if (!socketAt) return false; // nothing arrived since the page opened
  return Math.abs(Date.parse(listAt) - Date.parse(socketAt)) < 2000;
}

/**
 * Warnings the phone spoke (P8-T03, D-075). Like the timeline and the Q&A history (D-057), the list
 * is always the API's reply (GET /api/alerts/recent); an `alert` socket message only says "load
 * again". The newest row is highlighted when it is the one that just arrived.
 * @param {{ connection: string, latestAlertAt: string | undefined }} props
 */
export default function AlertsPanel({ connection, latestAlertAt }) {
  const online = connection === 'connected';
  const { value, error } = useLoadedValue(
    RECENT_ALERTS,
    recentAlertsResponseSchema,
    online,
    latestAlertAt,
    RELOAD_MS,
  );
  const alerts = value?.alerts;

  return (
    <Panel title="Warnings">
      {!online && (
        <p className="timeline-note" role="status">
          Not connected. Warnings reload when the connection returns.
        </p>
      )}
      {online && error && <p role="alert">Could not load the warnings: {error}</p>}
      {online && !error && !alerts && <p>Loading warnings…</p>}
      {alerts?.length === 0 && <p>No warnings yet.</p>}
      {alerts?.length > 0 && (
        <ol className="alerts-list" aria-label="Warnings, newest first">
          {alerts.map((alert, index) => (
            <li
              key={`${alert.at}-${index}`}
              className={
                index === 0 && justArrived(alert.at, latestAlertAt)
                  ? 'alert-row alert-new'
                  : 'alert-row'
              }
            >
              {alert.frame_id !== null && <EvidenceThumb frameId={alert.frame_id} />}
              <div>
                <strong>{KIND_LABELS[alert.kind]}</strong>{' '}
                <time dateTime={alert.at}>{new Date(alert.at).toLocaleTimeString()}</time>
                <p>{alert.message_en}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

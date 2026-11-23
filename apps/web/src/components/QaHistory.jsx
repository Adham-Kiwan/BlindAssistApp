import { useState } from 'react';
import { qaListSchema } from '@blindassist/shared';
import { useLoadedValue } from '../api/useLoadedValue.js';
import QaRow from './QaRow.jsx';

const NEWEST_QUESTIONS = '/api/qa?limit=20';
const RELOAD_MS = 15000; // "delete all" removes questions without sending an event

/**
 * The newest questions and answers (P6-T13). Like the timeline (D-057), the list is always the
 * API's reply; a `qa_answered` socket message, a feedback click or a reconnect only says "ask again".
 * @param {{ connection: string, latestQaId: number | undefined }} props
 */
export default function QaHistory({ connection, latestQaId }) {
  const online = connection === 'connected';
  const [feedbackVersion, setFeedbackVersion] = useState(0);
  const { value, error } = useLoadedValue(
    NEWEST_QUESTIONS,
    qaListSchema,
    online,
    `${latestQaId}-${feedbackVersion}`,
    RELOAD_MS,
  );
  const entries = value?.results;

  return (
    <div className="qa-history">
      <h3>History</h3>
      {!online && (
        <p className="timeline-note" role="status">
          Not connected. The history reloads when the connection returns.
        </p>
      )}
      {online && error && <p role="alert">Could not load the history: {error}</p>}
      {online && !error && !entries && <p>Loading questions…</p>}
      {entries?.length === 0 && <p>No questions asked yet.</p>}
      {entries?.length > 0 && (
        <ol className="timeline" tabIndex={0} aria-label="Questions, newest first">
          {entries.map((entry) => (
            <QaRow
              key={entry.id}
              entry={entry}
              onChanged={() => setFeedbackVersion((v) => v + 1)}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

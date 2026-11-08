import { useEffect, useState } from 'react';
import { sessionSchema } from '@blindassist/shared';
import { apiGet } from '../api/client.js';
import Panel from './Panel.jsx';

/**
 * First version of the status box (P5-T01): how many sessions the database holds.
 * P5-T03 adds fps, frames stored, latency and the provider.
 * @param {{ connection: string }} props
 */
export default function StatusPanel({ connection }) {
  const [sessionCount, setSessionCount] = useState(null);
  const [error, setError] = useState(null);

  // Loaded again after a reconnect, because the socket does not replay what was missed (D-043).
  useEffect(() => {
    if (connection !== 'connected') return undefined;
    let current = true; // a reply that arrives after a newer request started is ignored
    apiGet('/api/sessions', sessionSchema.array())
      .then((sessions) => {
        if (!current) return;
        setSessionCount(sessions.length);
        setError(null);
      })
      .catch((failure) => {
        if (current) setError(failure.message);
      });
    return () => {
      current = false;
    };
  }, [connection]);

  return (
    <Panel title="Status">
      {error ? (
        <p role="alert">Could not load sessions: {error}</p>
      ) : (
        <p>Saved sessions: {sessionCount ?? '…'}</p>
      )}
    </Panel>
  );
}

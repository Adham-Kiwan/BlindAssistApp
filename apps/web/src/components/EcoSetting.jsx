import { useState } from 'react';
import { streamStatusSchema } from '@blindassist/shared';
import { apiPost } from '../api/client.js';

/**
 * Eco mode (D-038, D-059). The box always shows what the API last announced on the socket, never a
 * local guess, so it cannot say "on" when the change did not happen.
 * @param {{ online: boolean, eco: boolean | null }} props  eco is null while the state is unknown
 */
export default function EcoSetting({ online, eco }) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState(null);
  const known = online && eco !== null;

  async function change(event) {
    setSaving(true);
    setProblem(null);
    try {
      await apiPost('/api/stream/settings', { eco: event.target.checked }, streamStatusSchema);
    } catch (failure) {
      setProblem(`Could not change eco mode: ${failure.message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="setting" data-setting="eco">
      <h3>Eco mode</h3>
      <label className="setting-row">
        <input
          type="checkbox"
          name="eco"
          checked={known && eco}
          disabled={!known || saving}
          onChange={change}
        />
        Take one frame about every 3 seconds:{' '}
        <strong data-eco-state>{known ? (eco ? 'on' : 'off') : '—'}</strong>
      </label>
      <p className="setting-note">
        Keeps the computer cooler. This lasts until the API restarts, then <code>ECO_MODE</code>{' '}
        from <code>.env</code> applies again.
      </p>
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}

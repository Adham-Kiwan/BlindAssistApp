import { useState } from 'react';
import { retentionSettingsSchema, retentionStatusSchema } from '@blindassist/shared';
import { apiPost } from '../api/client.js';
import { useLoadedValue } from '../api/useLoadedValue.js';

const RELOAD_MS = 10000; // the timer's runs send no event, so "last run" needs its own reload

/** "Last run 14:05:00, 3 frames deleted", or a plain sentence before the first run. */
function lastRunText(lastRun) {
  if (!lastRun) return 'Retention has not run yet.';
  const time = new Date(lastRun.at).toLocaleTimeString();
  return `Last run ${time}, ${lastRun.deleted} frame(s) deleted.`;
}

/**
 * How long frames are kept (D-059). `draft` is what is being typed and stays null until the field is
 * edited, so the 10 s reload can refresh the shown value without overwriting someone's typing.
 * @param {{ online: boolean, onChanged: () => void }} props
 */
export default function RetentionSetting({ online, onChanged }) {
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);
  const [problem, setProblem] = useState(null);
  const [saveCount, setSaveCount] = useState(0);
  const { value, error } = useLoadedValue(
    '/api/retention',
    retentionStatusSchema,
    online,
    saveCount,
    RELOAD_MS,
  );
  const status = online ? value : null; // an old value must not look current (D-054)
  const shown = draft ?? (status ? String(status.retention_minutes) : '');

  async function save(event) {
    event.preventDefault(); // otherwise the browser would reload the page
    setSaved(null);
    // Number('') is 0, so a blank field is refused by the same rule as a real 0.
    const parsed = retentionSettingsSchema.safeParse({ retention_minutes: Number(shown) });
    if (!parsed.success) {
      setProblem('Enter a whole number of minutes from 1 to 1440.');
      return;
    }
    setProblem(null);
    setSaving(true);
    try {
      const reply = await apiPost('/api/retention/settings', parsed.data, retentionStatusSchema);
      setDraft(null);
      setSaved(`Saved. ${reply.last_run?.deleted ?? 0} frame(s) deleted just now.`);
      setSaveCount((count) => count + 1);
      onChanged();
    } catch (failure) {
      setProblem(`Could not save: ${failure.message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="setting" data-setting="retention">
      <h3>Keep frames for</h3>
      {/* noValidate: the check in save() gives one plain message, the browser's would differ. */}
      <form className="setting-row" onSubmit={save} noValidate>
        <label>
          Minutes{' '}
          <input
            type="number"
            name="retention_minutes"
            min="1"
            max="1440"
            step="1"
            placeholder="—"
            value={shown}
            disabled={!online}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <button type="submit" className="setting-save" disabled={!online || saving}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </form>
      <p className="setting-note">
        Older frames are deleted straight away. This lasts until the API restarts, then{' '}
        <code>RETENTION_MINUTES</code> from <code>.env</code> applies again.
      </p>
      {status && <p className="setting-note">{lastRunText(status.last_run)}</p>}
      {saved && <p role="status">{saved}</p>}
      {problem && <p role="alert">{problem}</p>}
      {online && error && <p role="alert">Could not load retention: {error}</p>}
    </div>
  );
}

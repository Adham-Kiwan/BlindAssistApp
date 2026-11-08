const MODES = [
  { id: 'time', label: 'Time' },
  { id: 'text', label: 'Text' },
  { id: 'semantic', label: 'Semantic' },
];

const PLACEHOLDERS = {
  text: 'Words on a sign, for example EXIT',
  semantic: 'Describe the picture, in English or French',
};

/** "Session 12 · 08/11/2026, 14:05:00 · 30 frames", with the label when the session has one. */
function sessionName(session) {
  const started = new Date(session.started_at).toLocaleString();
  const label = session.label ? ` · ${session.label}` : '';
  return `Session ${session.id}${label} · ${started} · ${session.frame_count} frames`;
}

/**
 * The Search tab's mode, words and filters (P5-T05, D-058). It holds no state of its own.
 * @param {{
 *   form: { mode: string, q: string, sessionId: string, from: string, to: string },
 *   setField: (name: string, value: string) => void,
 *   onSubmit: () => void,
 *   sessions: import('@blindassist/shared').Session[],
 * }} props
 */
export default function SearchForm({ form, setField, onSubmit, sessions }) {
  const withFrames = sessions.filter((session) => session.frame_count > 0);
  // A chosen session can vanish from the list. Without its own option the box would show
  // "All sessions" while the search still used that session.
  const chosenIsMissing =
    form.sessionId !== '' && !withFrames.some((session) => String(session.id) === form.sessionId);
  const change = (event) => setField(event.target.name, event.target.value);

  return (
    <form
      className="search-form"
      onSubmit={(event) => {
        event.preventDefault(); // otherwise the browser would reload the page
        onSubmit();
      }}
    >
      <fieldset className="search-modes">
        <legend>Search by</legend>
        {MODES.map(({ id, label }) => (
          <label key={id}>
            <input
              type="radio"
              name="mode"
              value={id}
              checked={form.mode === id}
              onChange={change}
            />
            {label}
          </label>
        ))}
      </fieldset>

      {form.mode !== 'time' && (
        <label className="search-field search-words">
          Search for
          <input
            type="search"
            name="q"
            value={form.q}
            onChange={change}
            placeholder={PLACEHOLDERS[form.mode]}
            maxLength={200} // the API's limit
          />
        </label>
      )}

      <label className="search-field search-words">
        Session
        <select name="sessionId" value={form.sessionId} onChange={change}>
          <option value="">All sessions</option>
          {chosenIsMissing && <option value={form.sessionId}>Session {form.sessionId}</option>}
          {withFrames.map((session) => (
            <option key={session.id} value={String(session.id)}>
              {sessionName(session)}
            </option>
          ))}
        </select>
      </label>

      {/* step 1 = seconds can be set. Otherwise "to 14:05" would drop the rest of that minute. */}
      <label className="search-field">
        From
        <input type="datetime-local" name="from" step="1" value={form.from} onChange={change} />
      </label>
      <label className="search-field">
        To
        <input type="datetime-local" name="to" step="1" value={form.to} onChange={change} />
      </label>

      <button type="submit" className="search-submit">
        Search
      </button>
    </form>
  );
}

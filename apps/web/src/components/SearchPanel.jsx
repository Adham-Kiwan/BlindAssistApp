import { sessionSchema } from '@blindassist/shared';
import { MAX_RESULTS } from '../api/searchRequest.js';
import { useLoadedValue } from '../api/useLoadedValue.js';
import FrameRow from './FrameRow.jsx';
import Panel from './Panel.jsx';
import SearchForm from './SearchForm.jsx';

const sessionListSchema = sessionSchema.array(); // one object, so the loading effect does not repeat
const SESSIONS_RELOAD_MS = 10000; // a deleted session sends no event

const NO_RESULTS = {
  time: 'No frames in this time range.',
  text: 'No frame has all of these words in its text.',
  semantic: 'No frame looks close enough to this description.',
};

const ORDER = {
  time: 'newest first',
  text: 'best text match first',
  semantic: 'closest picture first',
};

/**
 * The Search tab (P5-T05, D-058): the form, then the rows of the last search.
 * @param {{
 *   search: ReturnType<typeof import('../api/useSearch.js').useSearch>,
 *   connection: string,
 *   latestFrameId: number | undefined,
 * }} props
 */
export default function SearchPanel({ search, connection, latestFrameId }) {
  const { form, setField, run, results, error, loading } = search;
  const { value: sessions } = useLoadedValue(
    '/api/sessions',
    sessionListSchema,
    connection === 'connected',
    latestFrameId, // a new session should be choosable as soon as it has a frame
    SESSIONS_RELOAD_MS,
  );

  return (
    <Panel title="Search">
      <SearchForm form={form} setField={setField} onSubmit={run} sessions={sessions ?? []} />
      {loading && (
        <p className="search-loading" role="status">
          Searching…
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {results?.length === 0 && (
        <p className="search-empty" role="status">
          {NO_RESULTS[form.mode]}
        </p>
      )}
      {results?.length > 0 && (
        <>
          <p className="search-count" role="status">
            {results.length} {results.length === 1 ? 'frame' : 'frames'}, {ORDER[form.mode]}.
            {results.length === MAX_RESULTS && ` Only the first ${MAX_RESULTS} are shown.`}
          </p>
          {/* tabIndex: the list scrolls on its own, so a keyboard must be able to reach it. */}
          <ol className="timeline" tabIndex={0} aria-label="Search results">
            {results.map((frame) => (
              <FrameRow key={frame.id} frame={frame} similarity={frame.similarity} />
            ))}
          </ol>
        </>
      )}
    </Panel>
  );
}

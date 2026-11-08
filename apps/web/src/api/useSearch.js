import { useRef, useState } from 'react';
import { apiGet } from './client.js';
import { buildSearchRequest } from './searchRequest.js';

const EMPTY_FORM = { mode: 'time', q: '', sessionId: '', from: '', to: '' };
const NO_OUTCOME = { results: null, error: null, loading: false };

/**
 * The Search tab's form and its last result (P5-T05, D-058). App calls this hook, not the panel,
 * because the panel is removed from the page when another tab is open and its state would go too.
 * A search runs only when `run` is called, so the rows do not move while they are being read.
 */
export function useSearch() {
  const [form, setForm] = useState(EMPTY_FORM);
  const [outcome, setOutcome] = useState(NO_OUTCOME);
  // Each search takes the next number. A reply whose number is no longer the latest is ignored,
  // so a slow search cannot replace the result of one started after it.
  const latestSearch = useRef(0);

  function setField(name, value) {
    setForm((current) => ({ ...current, [name]: value }));
    if (name === 'mode') {
      latestSearch.current += 1; // a reply still on its way belongs to the old mode
      setOutcome(NO_OUTCOME); // only semantic rows have a similarity, so rows cannot carry over
    }
  }

  async function run() {
    latestSearch.current += 1;
    const thisSearch = latestSearch.current;
    const request = buildSearchRequest(form);
    if (request.problem) {
      setOutcome({ ...NO_OUTCOME, error: request.problem });
      return;
    }
    setOutcome({ ...NO_OUTCOME, loading: true });
    try {
      const reply = await apiGet(request.path, request.schema, request.query);
      if (thisSearch === latestSearch.current)
        setOutcome({ ...NO_OUTCOME, results: reply.results });
    } catch (failure) {
      if (thisSearch === latestSearch.current)
        setOutcome({ ...NO_OUTCOME, error: `Search failed: ${failure.message}` });
    }
  }

  /** Forget the rows, and any reply still on its way, after the frames behind them are erased. */
  function clear() {
    latestSearch.current += 1;
    setOutcome(NO_OUTCOME);
  }

  return { form, setField, run, clear, ...outcome };
}

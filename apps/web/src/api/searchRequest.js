import { searchResultSchema, semanticSearchResultSchema } from '@blindassist/shared';

// Turns what is typed in the Search tab into one API request (P5-T05, D-058). No React here.

export const MAX_RESULTS = 50; // the same length as the timeline

const ENDPOINTS = {
  time: { path: '/api/search/time', schema: searchResultSchema },
  text: { path: '/api/search/text', schema: searchResultSchema },
  semantic: { path: '/api/search/semantic', schema: semanticSearchResultSchema },
};

/**
 * A datetime-local field holds the viewer's local time with no zone ("2026-11-08T14:05:00").
 * new Date() reads it as local time, and toISOString() writes the same moment in UTC for the API.
 * @param {string} localValue  '' when the field is empty
 */
function toUtc(localValue) {
  return localValue ? new Date(localValue).toISOString() : undefined;
}

/**
 * @param {{ mode: 'time' | 'text' | 'semantic', q: string, sessionId: string, from: string, to: string }} form
 * @returns {{ problem: string } | { path: string, schema: object, query: object }}
 *   `problem` = the page says this and sends nothing
 */
export function buildSearchRequest(form) {
  const words = form.mode === 'time' ? undefined : form.q.trim();
  if (words === '') return { problem: 'Type something to search for.' };

  const from = toUtc(form.from);
  const to = toUtc(form.to);
  // Both are UTC in the same format, so comparing them as text compares the moments.
  if (from && to && from > to) return { problem: '"From" must not be after "To".' };

  const { path, schema } = ENDPOINTS[form.mode];
  return {
    path,
    schema,
    query: { q: words, session_id: form.sessionId, from, to, limit: MAX_RESULTS },
  };
}

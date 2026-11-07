// Reciprocal-rank fusion (RRF) for hybrid search (D-023, D-033).
//
// Each search list ranks frames by its own score (ts_rank for OCR text, cosine similarity for CLIP).
// Those scores are not comparable: 0.1 in one means nothing in the other. RRF only uses each
// frame's POSITION in each list: score = Σ 1 / (k + rank), rank 1 = best. A frame found by several
// lists, or near the top of one, gets the highest score. k = 60 is the standard value: it keeps
// rank 1 from dwarfing rank 2 (1/61 vs 1/62).

/** The standard RRF constant (D-023). */
export const RRF_K = 60;

/**
 * Fuse ranked lists of frame rows into one list, best first.
 *
 * Besides the given lists, a "recency" list is added: the frames that some list found, newest
 * first. It is built only from frames already found, so recency can favour a newer match but can
 * never add a frame that matched nothing (D-033). No list found anything → [] ("I'm not sure").
 *
 * @param {{ name: string, rows: Array<{ id: string | number, captured_at: Date }> }[]} lists
 *   each list's rows are already sorted best first
 * @param {number} [k]
 * @returns {Array<{ row: object, score: number, matchedBy: string[] }>} sorted by score, newest first on ties
 */
export function fuseRanks(lists, k = RRF_K) {
  /** frame id → { row, score, matchedBy } */
  const fused = new Map();

  function addRank(id, row, rank, listName) {
    const entry = fused.get(id) ?? { row, score: 0, matchedBy: [] };
    entry.score += 1 / (k + rank);
    if (listName) entry.matchedBy.push(listName);
    fused.set(id, entry);
  }

  // 1. The real search lists: rank 1, 2, 3... in the order each list returned its rows.
  for (const list of lists) {
    list.rows.forEach((row, index) => addRank(String(row.id), row, index + 1, list.name));
  }

  // 2. The recency list over the frames found above. It is not named in matchedBy: it never
  //    finds a frame on its own, it only breaks near-ties in favour of the newer frame.
  const newestFirst = [...fused.values()].sort(byNewest);
  newestFirst.forEach((entry, index) => addRank(String(entry.row.id), entry.row, index + 1, null));

  // 3. Highest score first; equal scores → newest, then highest id (same tie-break as every search).
  return [...fused.values()].sort((a, b) => b.score - a.score || byNewest(a, b));
}

/** Sort helper: newer captured_at first, then higher id (ids grow with insertion order). */
function byNewest(a, b) {
  return b.row.captured_at - a.row.captured_at || Number(b.row.id) - Number(a.row.id);
}

import { pool } from './pool.js';
import { FRAME_COLUMNS } from './framesRepo.js';

// SQL for the search endpoints (D-030). Each function returns rows selected with FRAME_COLUMNS.

/**
 * Frames captured inside a time window, newest first (P2-T04).
 * A missing bound is passed as NULL, and `$1 IS NULL OR ...` then makes that condition always true,
 * so one query covers "between", "since", "until" and "latest N".
 * Served by the indexes frames_session_time (one session) and frames_captured_at (all sessions).
 * @param {{ from?: Date, to?: Date, sessionId?: number, limit: number }} q
 */
export async function framesInTimeRange({ from, to, sessionId, limit }) {
  const result = await pool.query(
    `SELECT ${FRAME_COLUMNS}
     FROM frames
     WHERE ($1::timestamptz IS NULL OR captured_at >= $1)
       AND ($2::timestamptz IS NULL OR captured_at <= $2)
       AND ($3::bigint IS NULL OR session_id = $3)
     ORDER BY captured_at DESC, id DESC  -- id breaks ties so equal timestamps keep a fixed order
     LIMIT $4`,
    [from ?? null, to ?? null, sessionId ?? null, limit],
  );
  return result.rows;
}

/**
 * Frames whose OCR text matches the words of `q`, best match first (P2-T05, D-031).
 * websearch_to_tsquery turns free text into a tsquery ("exit sortie" → 'exit' & 'sortie') and never
 * throws on odd input; 'simple_unaccent' is the same config that built the tsv column (D-021,
 * D-087), so both sides are lower-cased and lose their accents the same way (« réunion » = REUNION). `tsv @@ query` is answered by the GIN index frames_tsv.
 * ts_rank scores how well a row matches (more matching words, more often → higher).
 *
 * mode 'any' (used by hybrid search, D-033) matches frames with AT LEAST ONE of the words, so
 * "un panneau sortie" still finds a frame whose OCR text is only "SORTIE". Very short words are
 * ignored in that mode: OCR misreads leave stray letters ("a.") on many frames, and "a"/"un" would
 * then match them on almost every question. ts_rank still puts frames with more matching words first.
 * from/to (optional, inclusive) limit the capture time, like framesInTimeRange.
 * @param {{ q: string, mode?: 'all' | 'any', from?: Date, to?: Date, sessionId?: number, limit: number }} q
 */
export async function framesMatchingText({ q, mode = 'all', from, to, sessionId, limit }) {
  let text = q;
  if (mode === 'any') {
    const words = anyModeWords(q);
    if (words.length === 0) return []; // only short words or punctuation: nothing to look for
    text = words.join(' or '); // websearch_to_tsquery reads "exit or sortie" as 'exit' | 'sortie'
  }
  const result = await pool.query(
    `SELECT ${FRAME_COLUMNS}
     FROM frames, websearch_to_tsquery('simple_unaccent', $1) AS query
     WHERE tsv @@ query
       AND ($2::bigint IS NULL OR session_id = $2)
       AND ($4::timestamptz IS NULL OR captured_at >= $4)
       AND ($5::timestamptz IS NULL OR captured_at <= $5)
     ORDER BY ts_rank(tsv, query) DESC, captured_at DESC, id DESC  -- best match, then newest, then id
     LIMIT $3`,
    [text, sessionId ?? null, limit, from ?? null, to ?? null],
  );
  return result.rows;
}

/**
 * The words of `q` that count in 'any' mode: split on everything that is not a letter or a digit
 * (so "-" or quotes cannot become search operators), keep words of 3+ characters, or any word with
 * a digit (a bus number like "15").
 * @param {string} q
 * @returns {string[]}
 */
function anyModeWords(q) {
  return q.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3 || /\p{N}/u.test(word));
}

/**
 * Frames whose picture is closest to a query vector, most similar first (P2-T06, D-032).
 * `<=>` is pgvector's cosine distance (0 = same direction, 2 = opposite); similarity = 1 - distance.
 * Both vectors have length 1, so this similarity is just their dot product.
 * ORDER BY the distance lets Postgres use the HNSW index frames_embedding_hnsw. That index looks at
 * hnsw.ef_search (default 40) candidates, so at most ~40 rows come back per query: fine here.
 * Rows under `minSimilarity` are dropped: a weak match is not evidence (the "I'm not sure" rule).
 * from/to (optional, inclusive) limit the capture time, like framesInTimeRange (used by hybrid).
 * @param {{ vector: number[], from?: Date, to?: Date, sessionId?: number, minSimilarity: number, limit: number }} q
 */
export async function framesSimilarTo({ vector, from, to, sessionId, minSimilarity, limit }) {
  const result = await pool.query(
    `SELECT ${FRAME_COLUMNS}, 1 - (embedding <=> $1::vector) AS similarity
     FROM frames
     WHERE ($2::bigint IS NULL OR session_id = $2)
       AND 1 - (embedding <=> $1::vector) >= $3
       AND ($5::timestamptz IS NULL OR captured_at >= $5)
       AND ($6::timestamptz IS NULL OR captured_at <= $6)
     ORDER BY embedding <=> $1::vector, captured_at DESC, id DESC  -- closest, then newest, then id
     LIMIT $4`,
    // '[0.1, ...]' is pgvector's text form
    [JSON.stringify(vector), sessionId ?? null, minSimilarity, limit, from ?? null, to ?? null],
  );
  return result.rows;
}

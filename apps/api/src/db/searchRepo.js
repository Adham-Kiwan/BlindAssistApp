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
 * throws on odd input; 'simple' is the same config that built the tsv column (D-021), so both sides
 * are lower-cased the same way. `tsv @@ query` is answered by the GIN index frames_tsv.
 * ts_rank scores how well a row matches (more matching words, more often → higher).
 * @param {{ q: string, sessionId?: number, limit: number }} q
 */
export async function framesMatchingText({ q, sessionId, limit }) {
  const result = await pool.query(
    `SELECT ${FRAME_COLUMNS}
     FROM frames, websearch_to_tsquery('simple', $1) AS query
     WHERE tsv @@ query
       AND ($2::bigint IS NULL OR session_id = $2)
     ORDER BY ts_rank(tsv, query) DESC, captured_at DESC, id DESC  -- best match, then newest, then id
     LIMIT $3`,
    [q, sessionId ?? null, limit],
  );
  return result.rows;
}

/**
 * Frames whose picture is closest to a query vector, most similar first (P2-T06, D-032).
 * `<=>` is pgvector's cosine distance (0 = same direction, 2 = opposite); similarity = 1 - distance.
 * Both vectors have length 1, so this similarity is just their dot product.
 * ORDER BY the distance lets Postgres use the HNSW index frames_embedding_hnsw. That index looks at
 * hnsw.ef_search (default 40) candidates, so at most ~40 rows come back per query: fine here.
 * Rows under `minSimilarity` are dropped: a weak match is not evidence (the "I'm not sure" rule).
 * @param {{ vector: number[], sessionId?: number, minSimilarity: number, limit: number }} q
 */
export async function framesSimilarTo({ vector, sessionId, minSimilarity, limit }) {
  const result = await pool.query(
    `SELECT ${FRAME_COLUMNS}, 1 - (embedding <=> $1::vector) AS similarity
     FROM frames
     WHERE ($2::bigint IS NULL OR session_id = $2)
       AND 1 - (embedding <=> $1::vector) >= $3
     ORDER BY embedding <=> $1::vector, captured_at DESC, id DESC  -- closest, then newest, then id
     LIMIT $4`,
    [JSON.stringify(vector), sessionId ?? null, minSimilarity, limit], // '[0.1, ...]' is pgvector's text form
  );
  return result.rows;
}

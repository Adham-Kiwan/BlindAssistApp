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

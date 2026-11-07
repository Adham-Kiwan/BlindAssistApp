import { pool } from './pool.js';

// SQL for the `sessions` table. Each function = one query, so every query is easy to find and explain.

const SELECT_SESSION = `
  SELECT s.id, s.label, s.source, s.started_at, s.ended_at,
         (SELECT count(*) FROM frames f WHERE f.session_id = s.id) AS frame_count
  FROM sessions s`;

/** Dates come back from pg as Date objects; the API speaks ISO-8601 text. */
function toSession(row) {
  return {
    ...row,
    started_at: row.started_at.toISOString(),
    ended_at: row.ended_at ? row.ended_at.toISOString() : null,
  };
}

/**
 * @param {{label: string, source: string}} session
 * @returns {Promise<number>} the new session id
 */
export async function createSession({ label, source }) {
  const result = await pool.query(
    'INSERT INTO sessions (label, source) VALUES ($1, $2) RETURNING id',
    [label, source],
  );
  return result.rows[0].id;
}

/** @param {number} id */
export async function getSession(id) {
  const result = await pool.query(`${SELECT_SESSION} WHERE s.id = $1`, [id]);
  return result.rows[0] ? toSession(result.rows[0]) : null;
}

/** Newest first. */
export async function listSessions() {
  const result = await pool.query(`${SELECT_SESSION} ORDER BY s.started_at DESC, s.id DESC`);
  return result.rows.map(toSession);
}

/**
 * Delete the session row; ON DELETE CASCADE removes its frames, questions and alerts.
 * (The caller removes the session's files afterwards.)
 * @param {number} id
 * @returns {Promise<boolean>} false if there was no such session
 */
export async function deleteSession(id) {
  const result = await pool.query('DELETE FROM sessions WHERE id = $1', [id]);
  return result.rowCount === 1;
}

/**
 * "Delete all now" (D-034): every session (ON DELETE CASCADE removes their frames, questions and
 * alerts) plus questions/alerts that belong to no session. One transaction: all or nothing.
 * (The caller removes the files afterwards.)
 * @returns {Promise<{ sessions: number, frames: number }>} how many rows were removed
 */
export async function deleteAllData() {
  const client = await pool.connect(); // a transaction needs one fixed connection
  try {
    await client.query('BEGIN');
    // Count frames before the cascade removes them (DELETE only reports the sessions it deleted).
    const frames = (await client.query('SELECT count(*) AS n FROM frames')).rows[0].n;
    const sessions = (await client.query('DELETE FROM sessions')).rowCount;
    await client.query('DELETE FROM qa_log WHERE session_id IS NULL');
    await client.query('DELETE FROM alerts WHERE session_id IS NULL');
    await client.query('COMMIT');
    return { sessions, frames };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Mark a session as finished (the live stream it belonged to ended, D-041). Only the first call counts.
 * @param {number} id
 */
export async function endSession(id) {
  await pool.query('UPDATE sessions SET ended_at = now() WHERE id = $1 AND ended_at IS NULL', [id]);
}

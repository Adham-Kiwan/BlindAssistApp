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

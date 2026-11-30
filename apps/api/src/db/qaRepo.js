import { pool } from './pool.js';

// SQL for the Q&A log (P6-T10). Every answer is saved, abstentions too, so the dashboard history
// and the Phase 9 evaluation see exactly what the user heard. Only text is saved, never audio.

const QA_COLUMNS = `id, session_id, asked_at, language, question, answer, confidence, evidence_frame_ids,
  provider, latency_ms, feedback, intent, guard`;

/**
 * Save one answer and return the saved row.
 * @param {{ session_id: number | null, lang: string, question: string, answer: string,
 *   confidence: number | null, evidence_frame_ids: number[], provider: string, latency_ms: object,
 *   intent: string, guard: string }} qa
 */
export async function insertQa(qa) {
  const result = await pool.query(
    `INSERT INTO qa_log (session_id, language, question, answer, confidence, evidence_frame_ids,
                         provider, latency_ms, intent, guard)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING ${QA_COLUMNS}`,
    [
      qa.session_id,
      qa.lang,
      qa.question,
      qa.answer,
      qa.confidence,
      qa.evidence_frame_ids,
      qa.provider,
      JSON.stringify(qa.latency_ms),
      qa.intent,
      qa.guard,
    ],
  );
  return toQaEntry(result.rows[0]);
}

/**
 * The newest questions first (served by the qa_log_asked_at index).
 * @param {number} limit
 */
export async function listQa(limit) {
  const result = await pool.query(
    `SELECT ${QA_COLUMNS} FROM qa_log ORDER BY asked_at DESC, id DESC LIMIT $1`,
    [limit],
  );
  return result.rows.map(toQaEntry);
}

/**
 * Thumbs up (1), down (-1) or cleared (null). Returns the updated row, or null if the id is unknown.
 * @param {number} id
 * @param {1 | -1 | null} value
 */
export async function setFeedback(id, value) {
  const result = await pool.query(
    `UPDATE qa_log SET feedback = $2 WHERE id = $1 RETURNING ${QA_COLUMNS}`,
    [id, value],
  );
  return result.rows[0] ? toQaEntry(result.rows[0]) : null;
}

/**
 * Add the phone's timings to a question's latency_ms (P9-T05). `||` merges two jsonb objects, so
 * the server's own stages stay as they are. Returns the updated row, or null if the id is unknown.
 * @param {number} id
 * @param {{ to_reply_ms: number, to_speech_ms: number }} timing
 */
export async function addPhoneTiming(id, timing) {
  const result = await pool.query(
    `UPDATE qa_log
        SET latency_ms = latency_ms || jsonb_build_object('phone_to_reply', $2::int,
                                                          'phone_to_speech', $3::int)
      WHERE id = $1
  RETURNING ${QA_COLUMNS}`,
    [id, timing.to_reply_ms, timing.to_speech_ms],
  );
  return result.rows[0] ? toQaEntry(result.rows[0]) : null;
}

/**
 * A qa_log row as the API returns it (qaEntrySchema). pg returns bigint values as strings, so ids
 * are turned into numbers; the column is called `language`, the API field `lang`.
 */
function toQaEntry(row) {
  return {
    id: Number(row.id),
    asked_at: row.asked_at.toISOString(),
    session_id: row.session_id === null ? null : Number(row.session_id),
    question: row.question,
    lang: row.language,
    answer: row.answer,
    confidence: row.confidence,
    evidence_frame_ids: row.evidence_frame_ids.map(Number),
    intent: row.intent,
    guard: row.guard,
    provider: row.provider,
    latency_ms: row.latency_ms,
    feedback: row.feedback,
  };
}

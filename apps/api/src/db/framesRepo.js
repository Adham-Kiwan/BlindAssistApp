import { pool } from './pool.js';

// SQL for the `frames` table used by ingest and by GET /api/frames/:id.

/**
 * Has a frame with exactly these bytes been stored already? (idempotent ingest, D-026)
 * @param {string} sha256
 * @returns {Promise<number | null>} its id, or null
 */
export async function findIdBySha(sha256) {
  const result = await pool.query('SELECT id FROM frames WHERE content_sha256 = $1', [sha256]);
  return result.rows[0]?.id ?? null;
}

/**
 * The perceptual hashes of the session's most recent kept frames, newest first.
 * The stateless vision service compares the new frame against these (D-020, D-026).
 * @param {number} sessionId
 * @param {number} limit at most 20 (the vision service's maximum)
 * @returns {Promise<string[]>}
 */
export async function recentHashes(sessionId, limit = 20) {
  const result = await pool.query(
    'SELECT phash FROM frames WHERE session_id = $1 ORDER BY captured_at DESC, id DESC LIMIT $2',
    [sessionId, limit],
  );
  return result.rows.map((row) => row.phash);
}

/**
 * Insert one kept frame. If the same bytes were inserted in the meantime (two uploads racing),
 * ON CONFLICT does nothing and we return null instead of failing.
 * @param {object} f fields already taken from the /analyze reply and the storage module
 * @returns {Promise<number | null>} the new id, or null if the frame already existed
 */
export async function insertFrame(f) {
  const result = await pool.query(
    `INSERT INTO frames (
       session_id, captured_at, content_sha256, image_path, thumb_path, width, height, bytes,
       phash, nearest_distance, sharpness, brightness, contrast, clipped_dark, clipped_bright,
       quality_labels, enhanced, enhancement_applied, ocr_ran, ocr_text, ocr_conf, ocr_words,
       objects, embedding, vision_timings_ms)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
             $16, $17, $18, $19, $20, $21, $22, $23, $24::vector, $25)
     ON CONFLICT (content_sha256) DO NOTHING
     RETURNING id`,
    [
      f.sessionId,
      f.capturedAt,
      f.sha256,
      f.imagePath,
      f.thumbPath,
      f.width,
      f.height,
      f.bytes,
      f.phash,
      f.nearestDistance,
      f.quality.sharpness,
      f.quality.brightness,
      f.quality.contrast,
      f.quality.clipped_dark,
      f.quality.clipped_bright,
      f.quality.labels,
      f.enhancement !== null,
      f.enhancement?.applied ?? [],
      f.ocr?.ran ?? false,
      f.ocr?.text ?? '',
      f.ocr?.mean_confidence ?? null,
      JSON.stringify(f.ocr?.words ?? []),
      JSON.stringify(f.objects),
      // pgvector accepts the text form '[0.1,0.2,...]', which is exactly what JSON.stringify gives.
      JSON.stringify(f.embedding),
      JSON.stringify(f.timings),
    ],
  );
  return result.rows[0]?.id ?? null;
}

/**
 * The columns every "read a frame" query selects: what the API returns plus the file paths.
 * The 512-number embedding is left out on purpose (useless to a client, and large).
 * Shared with searchRepo.js so a search hit has exactly the same shape as GET /api/frames/:id.
 */
export const FRAME_COLUMNS = `id, session_id, captured_at, image_path, thumb_path, width, height, phash,
  nearest_distance, sharpness, brightness, contrast, quality_labels, enhanced,
  enhancement_applied, ocr_ran, ocr_text, ocr_conf, objects`;

/**
 * One frame for the API (without the embedding) plus its file paths.
 * @param {number} id
 */
export async function getFrame(id) {
  const result = await pool.query(`SELECT ${FRAME_COLUMNS} FROM frames WHERE id = $1`, [id]);
  return result.rows[0] ?? null;
}

/**
 * Retention (D-024, D-034): delete every frame captured more than `minutes` ago.
 * The cutoff is computed by Postgres (`now()`), so the API's clock does not matter.
 * RETURNING hands back the file paths of the deleted rows so the caller can remove the files.
 * The `frames_captured_at` index makes the WHERE a quick index range scan.
 * @param {number} minutes RETENTION_MINUTES
 * @returns {Promise<{ cutoff: Date, files: { image_path: string, thumb_path: string }[] }>}
 */
export async function deleteFramesOlderThan(minutes) {
  const result = await pool.query(
    `WITH cutoff AS (SELECT now() - make_interval(mins => $1) AS t),
          gone AS (DELETE FROM frames WHERE captured_at < (SELECT t FROM cutoff)
                   RETURNING image_path, thumb_path)
     SELECT (SELECT t FROM cutoff) AS cutoff,
            coalesce(json_agg(gone), '[]') AS files
     FROM gone`,
    [minutes],
  );
  return result.rows[0];
}

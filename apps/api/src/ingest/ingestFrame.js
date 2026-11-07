import { createHash } from 'node:crypto';
import { ingestResultSchema } from '@blindassist/shared';
import { findIdBySha, insertFrame, recentHashes } from '../db/framesRepo.js';
import { events } from '../events/bus.js';
import { deleteFiles, writeFrame } from '../storage/frameFiles.js';
import { analyzeFrame } from '../vision/visionClient.js';

// P2-T03: one frame in, one decision out. Used by POST /api/frames and by the live stream
// sampler (apps/api/src/stream/sampler.js, P3-T03). See docs/services/database.md → "Main flow" for the diagram.

// How many recent kept frames the duplicate check compares against (vision accepts ≤ 20, D-026).
const DEDUPE_HISTORY = 20;

/** Milliseconds since `start`, rounded to 0.1 ms. */
const since = (start) => Math.round((performance.now() - start) * 10) / 10;

/**
 * @param {object} input
 * @param {number} input.sessionId  must exist (the route checks)
 * @param {Date} input.capturedAt
 * @param {Buffer} input.image      JPEG or PNG bytes
 * @param {string} input.mimeType
 * @returns {Promise<import('@blindassist/shared').IngestResult>}
 */
export async function ingestFrame({ sessionId, capturedAt, image, mimeType }) {
  const start = performance.now();

  // 1. Idempotency: identical bytes → identical hash → answer from the database, skip vision.
  const sha256 = createHash('sha256').update(image).digest('hex');
  const existingId = await findIdBySha(sha256);
  if (existingId !== null)
    return ingestResultSchema.parse({ status: 'already_stored', frame_id: existingId });

  // 2. Ask the stateless vision service, giving it this session's recent history.
  const hashes = await recentHashes(sessionId, DEDUPE_HISTORY);
  const analysis = await analyzeFrame(image, mimeType, hashes);
  const visionMs = since(start);

  // 3. Dropped frames are not stored at all (D-026): only the decision is returned.
  if (!analysis.keep) {
    return ingestResultSchema.parse({
      status: 'dropped',
      drop_reason: analysis.drop_reason,
      phash: analysis.phash,
      nearest_distance: analysis.nearest_distance,
      timings_ms: { vision: visionMs, total: since(start) },
    });
  }

  // 4. Files first, then the row: a row must never point at a file that does not exist.
  const files = await writeFrame(sessionId, sha256, image);
  let frameId;
  try {
    frameId = await insertFrame({
      sessionId,
      capturedAt,
      sha256,
      ...files,
      phash: analysis.phash,
      nearestDistance: analysis.nearest_distance,
      quality: analysis.quality,
      enhancement: analysis.enhancement,
      ocr: analysis.ocr,
      objects: analysis.objects,
      embedding: analysis.embedding,
      timings: analysis.timings_ms,
    });
  } catch (error) {
    // Undo the files so the disk does not fill with images that no row knows about.
    await deleteFiles([files.imagePath, files.thumbPath]);
    throw error;
  }

  // 5. ON CONFLICT: the same bytes were stored by a parallel request a moment ago.
  //    Same bytes → same file names, so the files we just wrote are that frame's files.
  if (frameId === null) {
    return ingestResultSchema.parse({
      status: 'already_stored',
      frame_id: await findIdBySha(sha256),
    });
  }

  // 6. Tell live listeners (WebSocket /ws, P3-T05, D-043). Covers stream frames and uploads alike.
  events.emit('frame_stored', {
    frame_id: frameId,
    session_id: sessionId,
    captured_at: capturedAt.toISOString(),
    ocr_text: analysis.ocr?.text ?? '', // stored the same way in insertFrame
    labels: analysis.objects.map((o) => o.label),
    thumb_url: `/api/frames/${frameId}/thumb`, // same URL as toApiFrame() in http/frameJson.js
  });

  return ingestResultSchema.parse({
    status: 'stored',
    frame_id: frameId,
    phash: analysis.phash,
    nearest_distance: analysis.nearest_distance,
    timings_ms: {
      vision: visionMs,
      store: Math.round((since(start) - visionMs) * 10) / 10,
      total: since(start),
    },
  });
}

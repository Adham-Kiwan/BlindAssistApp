import { config } from '../config.js';
import { framesMatchingText, framesSimilarTo } from '../db/searchRepo.js';
import { embedText } from '../vision/visionClient.js';
import { fuseRanks } from './fuseRanks.js';

// Hybrid search as a plain function (D-023, D-033), shared by GET /api/search/hybrid and by the
// assistant's retrieval (P6-T03), so both always rank frames the same way.

// How many rows each list contributes before fusion, at least (D-033). Answers use a few frames,
// the HNSW index returns about 40 rows anyway, and rank 50+ adds less than 1/110.
// A bigger `limit` raises it so the caller can still get `limit` results.
const HYBRID_POOL = 50;

/**
 * Run the OCR-text list (any word) and the picture list (with its cutoff) at the same time, then
 * merge them by rank. Nothing found by either list → [] so the assistant can say "I'm not sure".
 * @param {{ q: string, from?: Date, to?: Date, sessionId?: number, limit: number, minSimilarity?: number }} query
 * @returns {Promise<Array<{ row: object, score: number, similarity: number | null, matchedBy: string[] }>>}
 *   best fused score first; `row` is a frames row selected with FRAME_COLUMNS
 */
export async function hybridSearch({ q, from, to, sessionId, limit, minSimilarity }) {
  const filters = { from, to, sessionId, limit: Math.max(HYBRID_POOL, limit) };
  const [textRows, pictureRows] = await Promise.all([
    framesMatchingText({ ...filters, q, mode: 'any' }),
    embedText(q).then((vector) =>
      framesSimilarTo({
        ...filters,
        vector,
        minSimilarity: minSimilarity ?? config.SEMANTIC_MIN_SIMILARITY,
      }),
    ),
  ]);

  // The similarity of each frame the picture list found, so every result can report it.
  const similarityById = new Map(
    pictureRows.map((row) => [String(row.id), Number(row.similarity)]),
  );
  const fused = fuseRanks([
    { name: 'text', rows: textRows },
    { name: 'semantic', rows: pictureRows },
  ]);
  return fused.slice(0, limit).map(({ row, score, matchedBy }) => ({
    row,
    score,
    similarity: similarityById.get(String(row.id)) ?? null,
    matchedBy,
  }));
}

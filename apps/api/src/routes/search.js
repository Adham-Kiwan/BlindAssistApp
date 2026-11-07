import { Router } from 'express';
import {
  searchResultSchema,
  semanticSearchQuerySchema,
  semanticSearchResultSchema,
  textSearchQuerySchema,
  timeSearchQuerySchema,
} from '@blindassist/shared';
import { config } from '../config.js';
import { framesInTimeRange, framesMatchingText, framesSimilarTo } from '../db/searchRepo.js';
import { getSession } from '../db/sessionsRepo.js';
import { HttpError } from '../http/errors.js';
import { toApiFrame } from '../http/frameJson.js';
import { embedText } from '../vision/visionClient.js';

// /api/search — find stored frames (D-030). Hybrid search is added in P2-T07.
export const searchRouter = Router();

// GET /api/search/time?from=&to=&session_id=&limit=  → { results: Frame[] }, newest first.
searchRouter.get('/time', async (req, res) => {
  const query = timeSearchQuerySchema.parse(req.query); // bad dates, from > to, limit 0 → 400
  if (query.session_id && !(await getSession(query.session_id)))
    throw new HttpError(404, 'session not found');

  const rows = await framesInTimeRange({
    from: query.from ? new Date(query.from) : undefined,
    to: query.to ? new Date(query.to) : undefined,
    sessionId: query.session_id,
    limit: query.limit,
  });
  res.json(searchResultSchema.parse({ results: rows.map(toApiFrame) }));
});

// GET /api/search/text?q=&session_id=&limit=  → { results: Frame[] }, best OCR-text match first (D-031).
searchRouter.get('/text', async (req, res) => {
  const query = textSearchQuerySchema.parse(req.query); // missing/blank/too long q, bad limit → 400
  if (query.session_id && !(await getSession(query.session_id)))
    throw new HttpError(404, 'session not found');

  const rows = await framesMatchingText({
    q: query.q,
    sessionId: query.session_id,
    limit: query.limit,
  });
  res.json(searchResultSchema.parse({ results: rows.map(toApiFrame) }));
});

// GET /api/search/semantic?q=&session_id=&limit=&min_similarity=
//   → { results: (Frame & { similarity })[] }, most similar picture first (D-032).
// The text (EN or FR) becomes a CLIP vector in the vision service, then Postgres compares it with
// every frame's image vector.
searchRouter.get('/semantic', async (req, res) => {
  const query = semanticSearchQuerySchema.parse(req.query); // missing/blank q, bad limit/cutoff → 400
  if (query.session_id && !(await getSession(query.session_id)))
    throw new HttpError(404, 'session not found');

  const rows = await framesSimilarTo({
    vector: await embedText(query.q),
    sessionId: query.session_id,
    minSimilarity: query.min_similarity ?? config.SEMANTIC_MIN_SIMILARITY,
    limit: query.limit,
  });
  const results = rows.map((row) => ({
    ...toApiFrame(row),
    similarity: Number(row.similarity), // pg returns float8 as a number; Number() makes it explicit
  }));
  res.json(semanticSearchResultSchema.parse({ results }));
});

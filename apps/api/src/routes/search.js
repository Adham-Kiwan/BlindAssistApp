import { Router } from 'express';
import {
  searchResultSchema,
  textSearchQuerySchema,
  timeSearchQuerySchema,
} from '@blindassist/shared';
import { framesInTimeRange, framesMatchingText } from '../db/searchRepo.js';
import { getSession } from '../db/sessionsRepo.js';
import { HttpError } from '../http/errors.js';
import { toApiFrame } from '../http/frameJson.js';

// /api/search — find stored frames (D-030). Semantic and hybrid search are added in P2-T06..T07.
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

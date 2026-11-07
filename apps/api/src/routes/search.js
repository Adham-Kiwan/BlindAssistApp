import { Router } from 'express';
import { searchResultSchema, timeSearchQuerySchema } from '@blindassist/shared';
import { framesInTimeRange } from '../db/searchRepo.js';
import { getSession } from '../db/sessionsRepo.js';
import { HttpError } from '../http/errors.js';
import { toApiFrame } from '../http/frameJson.js';

// /api/search — find stored frames. Text, semantic and hybrid search are added in P2-T05..T07.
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

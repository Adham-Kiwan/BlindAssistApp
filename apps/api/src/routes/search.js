import { Router } from 'express';
import {
  hybridSearchQuerySchema,
  hybridSearchResultSchema,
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
import { hybridSearch } from '../search/hybridSearch.js';
import { embedText } from '../vision/visionClient.js';

// /api/search — find stored frames (D-030): by time, OCR text, picture (semantic) or all fused (hybrid).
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

// GET /api/search/text?q=&session_id=&from=&to=&limit=  → { results: Frame[] }, best OCR-text match first (D-031).
searchRouter.get('/text', async (req, res) => {
  const query = textSearchQuerySchema.parse(req.query); // missing/blank/too long q, bad dates/limit, from > to → 400
  if (query.session_id && !(await getSession(query.session_id)))
    throw new HttpError(404, 'session not found');

  const rows = await framesMatchingText({
    q: query.q,
    from: query.from ? new Date(query.from) : undefined,
    to: query.to ? new Date(query.to) : undefined,
    sessionId: query.session_id,
    limit: query.limit,
  });
  res.json(searchResultSchema.parse({ results: rows.map(toApiFrame) }));
});

// GET /api/search/semantic?q=&session_id=&from=&to=&limit=&min_similarity=
//   → { results: (Frame & { similarity })[] }, most similar picture first (D-032).
// The text (EN or FR) becomes a CLIP vector in the vision service, then Postgres compares it with
// every frame's image vector.
searchRouter.get('/semantic', async (req, res) => {
  const query = semanticSearchQuerySchema.parse(req.query); // missing/blank q, bad dates/limit/cutoff, from > to → 400
  if (query.session_id && !(await getSession(query.session_id)))
    throw new HttpError(404, 'session not found');

  const rows = await framesSimilarTo({
    vector: await embedText(query.q),
    from: query.from ? new Date(query.from) : undefined,
    to: query.to ? new Date(query.to) : undefined,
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

// GET /api/search/hybrid?q=&session_id=&from=&to=&limit=&min_similarity=
//   → { results: (Frame & { score, similarity, matched_by })[] }, best fused score first (D-023, D-033).
// The work is done by hybridSearch(), which the assistant uses too (P6-T03).
searchRouter.get('/hybrid', async (req, res) => {
  const query = hybridSearchQuerySchema.parse(req.query); // bad q/dates/limit/cutoff, from > to → 400
  if (query.session_id && !(await getSession(query.session_id)))
    throw new HttpError(404, 'session not found');

  const found = await hybridSearch({
    q: query.q,
    from: query.from ? new Date(query.from) : undefined,
    to: query.to ? new Date(query.to) : undefined,
    sessionId: query.session_id,
    limit: query.limit,
    minSimilarity: query.min_similarity,
  });
  const results = found.map(({ row, score, similarity, matchedBy }) => ({
    ...toApiFrame(row),
    score,
    similarity,
    matched_by: matchedBy,
  }));
  res.json(hybridSearchResultSchema.parse({ results }));
});

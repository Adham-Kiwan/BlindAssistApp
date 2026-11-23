import { Router } from 'express';
import {
  idParamSchema,
  qaEntrySchema,
  qaFeedbackSchema,
  qaListQuerySchema,
  qaListSchema,
} from '@blindassist/shared';
import { listQa, setFeedback } from '../db/qaRepo.js';
import { HttpError } from '../http/errors.js';

// /api/qa — the Q&A history for the dashboard (P6-T10, P6-T13).
export const qaRouter = Router();

// GET /api/qa?limit=  → { results: QaEntry[] }, newest first.
qaRouter.get('/', async (req, res) => {
  const { limit } = qaListQuerySchema.parse(req.query);
  res.json(qaListSchema.parse({ results: await listQa(limit) }));
});

// POST /api/qa/:id/feedback  { value: 1 | -1 | null }  → the updated entry.
qaRouter.post('/:id/feedback', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const { value } = qaFeedbackSchema.parse(req.body);
  const entry = await setFeedback(id, value);
  if (!entry) throw new HttpError(404, 'question not found');
  res.json(qaEntrySchema.parse(entry));
});

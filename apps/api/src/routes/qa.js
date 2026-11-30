import { Router } from 'express';
import {
  idParamSchema,
  qaEntrySchema,
  qaFeedbackSchema,
  qaListQuerySchema,
  qaListSchema,
  qaTimingSchema,
} from '@blindassist/shared';
import { addPhoneTiming, listQa, setFeedback } from '../db/qaRepo.js';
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

// POST /api/qa/:id/timing  { to_reply_ms, to_speech_ms }  → the updated entry (P9-T05, D-080).
// The phone measures from its final transcript to the reply and to the voice starting, then posts
// the numbers here; they are kept next to the server's own stages in latency_ms.
qaRouter.post('/:id/timing', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  const entry = await addPhoneTiming(id, qaTimingSchema.parse(req.body));
  if (!entry) throw new HttpError(404, 'question not found');
  res.json(qaEntrySchema.parse(entry));
});

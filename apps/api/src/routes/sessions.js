import { Router } from 'express';
import { createSessionSchema, idParamSchema, sessionSchema } from '@blindassist/shared';
import { createSession, deleteSession, getSession, listSessions } from '../db/sessionsRepo.js';
import { HttpError } from '../http/errors.js';
import { deleteSessionDir } from '../storage/frameFiles.js';

// /api/sessions — create, list, read, delete. Every input and output goes through a Zod schema.
export const sessionsRouter = Router();

sessionsRouter.post('/', async (req, res) => {
  const body = createSessionSchema.parse(req.body ?? {});
  const id = await createSession(body);
  res.status(201).json(sessionSchema.parse(await getSession(id)));
});

sessionsRouter.get('/', async (_req, res) => {
  res.json(sessionSchema.array().parse(await listSessions()));
});

sessionsRouter.get('/:id', async (req, res) => {
  const session = await getSession(idParamSchema.parse(req.params.id));
  if (!session) throw new HttpError(404, 'session not found');
  res.json(sessionSchema.parse(session));
});

sessionsRouter.delete('/:id', async (req, res) => {
  const id = idParamSchema.parse(req.params.id);
  // Rows first (cascade removes the frames), then the folder: no row is ever left pointing at a
  // deleted file. If the folder delete fails, only orphan files remain, never broken rows.
  if (!(await deleteSession(id))) throw new HttpError(404, 'session not found');
  await deleteSessionDir(id);
  res.status(204).end();
});

import { Router } from 'express';
import { deleteAllResultSchema } from '@blindassist/shared';
import { deleteAllData } from '../db/sessionsRepo.js';
import { deleteAllFrameFiles } from '../storage/frameFiles.js';

// /api/data — "delete all now" (D-034, privacy): every session, frame, question, alert and file.
export const dataRouter = Router();

dataRouter.delete('/', async (_req, res) => {
  // Rows first, then files (same order as session delete and retention).
  const counts = await deleteAllData();
  await deleteAllFrameFiles();
  res.json(deleteAllResultSchema.parse(counts));
});

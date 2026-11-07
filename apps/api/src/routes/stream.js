import { Router } from 'express';
import { streamStatusSchema } from '@blindassist/shared';
import { getStreamStatus } from '../stream/sampler.js';

// /api/stream — the live stream sampler's status (P3-T03, D-041).
export const streamRouter = Router();

streamRouter.get('/', (_req, res) => {
  res.json(streamStatusSchema.parse(getStreamStatus()));
});

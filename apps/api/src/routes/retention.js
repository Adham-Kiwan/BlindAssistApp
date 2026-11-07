import { Router } from 'express';
import { retentionRunSchema, retentionStatusSchema } from '@blindassist/shared';
import { config } from '../config.js';
import { getLastRun, runRetention } from '../retention/retention.js';

// /api/retention — see the retention settings and last run, or run it now (D-034).
export const retentionRouter = Router();

retentionRouter.get('/', (_req, res) => {
  res.json(
    retentionStatusSchema.parse({
      retention_minutes: config.RETENTION_MINUTES,
      interval_seconds: config.RETENTION_INTERVAL_SECONDS,
      last_run: getLastRun(),
    }),
  );
});

retentionRouter.post('/run', async (_req, res) => {
  res.json(retentionRunSchema.parse(await runRetention()));
});

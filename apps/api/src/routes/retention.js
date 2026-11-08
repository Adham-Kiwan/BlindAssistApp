import { Router } from 'express';
import {
  retentionRunSchema,
  retentionSettingsSchema,
  retentionStatusSchema,
} from '@blindassist/shared';
import { config } from '../config.js';
import {
  getLastRun,
  getRetentionMinutes,
  runRetention,
  setRetentionMinutes,
} from '../retention/retention.js';

// /api/retention — see the retention settings and last run, run it now (D-034), or change the
// limit until the API restarts (D-059).
export const retentionRouter = Router();

function retentionStatus() {
  return retentionStatusSchema.parse({
    retention_minutes: getRetentionMinutes(),
    interval_seconds: config.RETENTION_INTERVAL_SECONDS,
    last_run: getLastRun(),
  });
}

retentionRouter.get('/', (_req, res) => {
  res.json(retentionStatus());
});

retentionRouter.post('/run', async (_req, res) => {
  res.json(retentionRunSchema.parse(await runRetention()));
});

// A bad body (unknown key, not a whole number, out of range…) → 400.
retentionRouter.post('/settings', async (req, res) => {
  const { retention_minutes: minutes } = retentionSettingsSchema.parse(req.body ?? {});
  await setRetentionMinutes(minutes);
  res.json(retentionStatus());
});

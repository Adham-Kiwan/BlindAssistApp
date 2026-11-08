import { Router } from 'express';
import { providerStatusSchema } from '@blindassist/shared';
import { config } from '../config.js';

// /api/provider — which AI service .env selects (D-056). Shown on the dashboard's status panel.
export const providerRouter = Router();

providerRouter.get('/', (_req, res) => {
  res.json(providerStatusSchema.parse({ provider: config.VLM_PROVIDER }));
});

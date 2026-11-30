import { Router } from 'express';
import { providerStatusSchema } from '@blindassist/shared';
import { config } from '../config.js';

// /api/provider — which AI service .env selects (D-056), its model and per-minute cap (P9).
// Shown on the dashboard's status panel; read by scripts/eval to name and pace the model.
export const providerRouter = Router();

/** The model name each provider is configured with in .env (D-063). */
const MODEL = {
  gemini: config.GEMINI_MODEL,
  claude: config.CLAUDE_MODEL,
  openai: config.OPENAI_COMPAT_MODEL,
  mock: 'mock',
};

providerRouter.get('/', (_req, res) => {
  res.json(
    providerStatusSchema.parse({
      provider: config.VLM_PROVIDER,
      model: MODEL[config.VLM_PROVIDER],
      max_rpm: config.VLM_MAX_RPM,
    }),
  );
});

import { z } from 'zod';

// Which AI service answers questions, chosen with VLM_PROVIDER in .env (D-009, D-056).

export const vlmProviderSchema = z.enum(['gemini', 'claude', 'openai', 'mock']);

/** Reply of GET /api/provider. */
export const providerStatusSchema = z.object({
  provider: vlmProviderSchema,
});

/** @typedef {z.infer<typeof providerStatusSchema>} ProviderStatus */

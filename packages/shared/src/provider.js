import { z } from 'zod';

// Which AI service answers questions, chosen with VLM_PROVIDER in .env (D-009, D-056).

export const vlmProviderSchema = z.enum(['gemini', 'claude', 'openai', 'mock']);

/** Reply of GET /api/provider. */
export const providerStatusSchema = z.object({
  provider: vlmProviderSchema,
  // The exact model, so evaluation results say which one answered (P9, D-079); "mock" for the mock.
  model: z.string(),
  // At most this many AI calls start per minute (VLM_MAX_RPM); the evaluation paces itself by it.
  max_rpm: z.number().int().positive(),
});

/** @typedef {z.infer<typeof providerStatusSchema>} ProviderStatus */

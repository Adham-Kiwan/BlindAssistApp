import { z } from 'zod';
import { frameSchema, idParamSchema } from './frames.js';

// Query and reply shapes for the /api/search/* endpoints (D-030).
// Query-string values always arrive as text, so numbers use z.coerce.

/** GET /api/search/time — frames captured between `from` and `to` (both optional, both inclusive). */
export const timeSearchQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
    session_id: idParamSchema.optional(), // missing = search every session
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((q) => !q.from || !q.to || new Date(q.from) <= new Date(q.to), {
    message: '"from" must not be after "to"',
    path: ['from'],
  });

/** Reply of every search endpoint: matching frames, best (here: newest) first. */
export const searchResultSchema = z.object({
  results: frameSchema.array(),
});

/** @typedef {z.infer<typeof timeSearchQuerySchema>} TimeSearchQuery */
/** @typedef {z.infer<typeof searchResultSchema>} SearchResult */

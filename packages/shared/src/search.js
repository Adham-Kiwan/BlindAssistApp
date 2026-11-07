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

/** GET /api/search/text — frames whose OCR text matches the words in `q` (D-031). */
export const textSearchQuerySchema = z.object({
  // trim() runs before min(1), so "   " counts as empty and is refused (400).
  q: z.string().trim().min(1).max(200),
  session_id: idParamSchema.optional(), // missing = search every session
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** Reply of every search endpoint: matching frames, best first (time: newest; text: best match). */
export const searchResultSchema = z.object({
  results: frameSchema.array(),
});

/** @typedef {z.infer<typeof timeSearchQuerySchema>} TimeSearchQuery */
/** @typedef {z.infer<typeof textSearchQuerySchema>} TextSearchQuery */
/** @typedef {z.infer<typeof searchResultSchema>} SearchResult */

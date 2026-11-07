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

/** GET /api/search/semantic — frames that look like the words in `q`, any language (D-032). */
export const semanticSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  session_id: idParamSchema.optional(), // missing = search every session
  limit: z.coerce.number().int().min(1).max(100).default(20),
  // Missing = the server default (config SEMANTIC_MIN_SIMILARITY). Cosine similarity is between -1 and 1.
  min_similarity: z.coerce.number().min(-1).max(1).optional(),
});

/** Reply of every search endpoint: matching frames, best first (time: newest; text: best match). */
export const searchResultSchema = z.object({
  results: frameSchema.array(),
});

/** Reply of /api/search/semantic: same frames, plus how close each one is to the query (1 = identical). */
export const semanticSearchResultSchema = z.object({
  results: frameSchema.extend({ similarity: z.number().min(-1).max(1) }).array(),
});

/** @typedef {z.infer<typeof timeSearchQuerySchema>} TimeSearchQuery */
/** @typedef {z.infer<typeof textSearchQuerySchema>} TextSearchQuery */
/** @typedef {z.infer<typeof semanticSearchQuerySchema>} SemanticSearchQuery */
/** @typedef {z.infer<typeof searchResultSchema>} SearchResult */
/** @typedef {z.infer<typeof semanticSearchResultSchema>} SemanticSearchResult */

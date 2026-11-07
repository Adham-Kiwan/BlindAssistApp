import { z } from 'zod';
import { detectedObjectSchema } from './vision.js';

/** A positive integer id taken from a URL or a form field (always text on the wire). */
export const idParamSchema = z.coerce.number().int().positive();

/** Text fields sent next to the image in POST /api/frames (multipart form). */
export const ingestFieldsSchema = z.object({
  session_id: idParamSchema,
  // When the camera saw the frame. Missing = "now". The Phase 3 sampler sends its own clock.
  captured_at: z.iso.datetime({ offset: true }).optional(),
});

const hex16 = z.string().regex(/^[0-9a-f]{16}$/);

/** Reply of POST /api/frames: one of three outcomes. */
export const ingestResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('stored'),
    frame_id: z.number().int().positive(),
    phash: hex16,
    nearest_distance: z.number().int().nullable(),
    timings_ms: z.object({ vision: z.number(), store: z.number(), total: z.number() }),
  }),
  z.object({
    // The same bytes were stored before: nothing was analysed or written again.
    status: z.literal('already_stored'),
    frame_id: z.number().int().positive(),
  }),
  z.object({
    status: z.literal('dropped'),
    drop_reason: z.enum(['unrecoverable', 'duplicate']),
    phash: hex16,
    nearest_distance: z.number().int().nullable(),
    timings_ms: z.object({ vision: z.number(), total: z.number() }),
  }),
]);

/** A stored frame as the API returns it (no embedding: 512 numbers are useless to a client). */
export const frameSchema = z.object({
  id: z.number().int().positive(),
  session_id: z.number().int().positive(),
  captured_at: z.iso.datetime({ offset: true }),
  image_url: z.string(),
  thumb_url: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  phash: hex16,
  nearest_distance: z.number().int().nullable(),
  sharpness: z.number(),
  brightness: z.number(),
  contrast: z.number(),
  quality_labels: z.array(z.string()),
  enhanced: z.boolean(),
  enhancement_applied: z.array(z.string()),
  ocr_ran: z.boolean(),
  ocr_text: z.string(),
  ocr_conf: z.number().nullable(),
  objects: z.array(detectedObjectSchema),
});

/** @typedef {z.infer<typeof ingestResultSchema>} IngestResult */
/** @typedef {z.infer<typeof frameSchema>} Frame */

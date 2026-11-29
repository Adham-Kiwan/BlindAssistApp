import { z } from 'zod';

// The vision service's POST /analyze reply, mirrored field by field from
// services/vision/app/schemas.py (Pydantic). If the Python side changes shape,
// the API fails loudly here instead of storing wrong data.

const hex16 = z.string().regex(/^[0-9a-f]{16}$/);

export const qualitySchema = z.object({
  sharpness: z.number(),
  brightness: z.number(),
  contrast: z.number(),
  clipped_dark: z.number(),
  clipped_bright: z.number(),
  labels: z.array(z.string()),
});

export const enhancementSchema = z.object({
  recoverable: z.boolean(),
  applied: z.array(z.string()),
  before: z.record(z.string(), z.unknown()),
  after: z.record(z.string(), z.unknown()),
  // D-077: which reading OCR kept when the frame was repaired; null/absent when OCR did not run
  ocr_source: z.enum(['original', 'repaired']).nullish(),
});

export const ocrWordSchema = z.object({
  text: z.string(),
  confidence: z.number(),
  bbox: z.array(z.number().int()).length(4), // [x, y, width, height] in pixels
});

export const ocrSchema = z.object({
  ran: z.boolean(),
  text: z.string(),
  mean_confidence: z.number(),
  words: z.array(ocrWordSchema),
});

export const detectedObjectSchema = z.object({
  label: z.string(),
  confidence: z.number(),
  bbox: z.array(z.number()).length(4), // [x1, y1, x2, y2] as fractions 0-1
});

/** P8-T01: CLIP zero-shot share for one hazard kind (services/vision/app/hazards.py). */
export const hazardSchema = z.object({
  kind: z.enum(['closed_door', 'stairs', 'obstacle']),
  score: z.number().min(0).max(1),
  likely: z.boolean(),
});

export const analyzeResponseSchema = z.object({
  keep: z.boolean(),
  drop_reason: z.enum(['unrecoverable', 'duplicate']).nullable(),
  phash: hex16,
  nearest_distance: z.number().int().nullable(),
  quality: qualitySchema,
  enhancement: enhancementSchema.nullable(),
  ocr: ocrSchema.nullable(),
  objects: z.array(detectedObjectSchema),
  embedding: z.array(z.number()).length(512).nullable(),
  hazards: z.array(hazardSchema).length(3).nullable(), // null when the frame was dropped
  timings_ms: z.record(z.string(), z.number().nullable()),
});

/** @typedef {z.infer<typeof analyzeResponseSchema>} AnalyzeResponse */
/** @typedef {z.infer<typeof hazardSchema>} Hazard */

/** The vision service's POST /embed-text reply: the query text as a normalised 512-d CLIP vector. */
export const embedTextResponseSchema = z.object({
  embedding: z.array(z.number()).length(512),
});

/** @typedef {z.infer<typeof embedTextResponseSchema>} EmbedTextResponse */

import { z } from 'zod';

// A session = one continuous use of the camera (see apps/api/migrations/001_sessions.sql).

export const sessionSourceSchema = z.enum(['upload', 'webrtc', 'smoke']);

/** Body of POST /api/sessions. */
export const createSessionSchema = z.object({
  label: z.string().max(100).default(''),
  source: sessionSourceSchema.default('upload'),
});

/** A session as the API returns it. */
export const sessionSchema = z.object({
  id: z.number().int().positive(),
  label: z.string(),
  source: sessionSourceSchema,
  started_at: z.iso.datetime({ offset: true }),
  ended_at: z.iso.datetime({ offset: true }).nullable(),
  frame_count: z.number().int().nonnegative(),
});

/** @typedef {z.infer<typeof sessionSchema>} Session */

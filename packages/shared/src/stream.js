import { z } from 'zod';

// Live stream sampler status (P3-T03, D-041) and runtime settings (P3-T04, D-042).

export const streamStateSchema = z.enum([
  'offline', // ffmpeg is not running (no publisher, or waiting before the next retry)
  'connecting', // ffmpeg started, no frame received yet
  'live', // frames are arriving
]);

export const streamStatusSchema = z.object({
  state: streamStateSchema,
  session_id: z.number().int().positive().nullable(), // session of the current connection
  fps: z.number().positive(), // frames per second the sampler asks ffmpeg for (0.33 in eco mode)
  eco: z.boolean(), // eco mode on (D-038): fewer frames, cooler Mac
  retry_delay_ms: z.number().int().positive(), // how long the sampler waits before its next try (2 s → 10 s)
  connected_at: z.iso.datetime({ offset: true }).nullable(), // first frame of this connection
  last_frame_at: z.iso.datetime({ offset: true }).nullable(),
  // Counters since the API started (all connections together).
  counts: z.object({
    received: z.number().int().nonnegative(), // JPEGs ffmpeg gave us
    stored: z.number().int().nonnegative(), // ingest kept the frame
    dropped: z.number().int().nonnegative(), // ingest dropped it (unrecoverable or duplicate)
    already_stored: z.number().int().nonnegative(), // identical bytes seen before
    dropped_busy: z.number().int().nonnegative(), // replaced in the latest-frame slot by a newer frame (D-038)
    errors: z.number().int().nonnegative(), // ingest threw (vision or database down…)
  }),
  last_error: z.string().nullable(),
});

/** @typedef {z.infer<typeof streamStatusSchema>} StreamStatus */

/**
 * Body of POST /api/stream/settings (D-042). Both keys are optional but at least one must be sent;
 * an unknown key is an error (strict) so a typo like `{ "ecco": true }` is not silently ignored.
 */
export const streamSettingsSchema = z
  .object({
    fps: z.number().positive().max(5).optional(), // same limit as SAMPLE_FPS in the API config
    eco: z.boolean().optional(),
  })
  .strict()
  .refine((body) => body.fps !== undefined || body.eco !== undefined, {
    message: 'send at least one of: fps, eco',
  });

/** @typedef {z.infer<typeof streamSettingsSchema>} StreamSettings */

import { z } from 'zod';

// Live stream sampler status (P3-T03, D-041): what GET /api/stream returns.

export const streamStateSchema = z.enum([
  'offline', // ffmpeg is not running (no publisher, or waiting before the next retry)
  'connecting', // ffmpeg started, no frame received yet
  'live', // frames are arriving
]);

export const streamStatusSchema = z.object({
  state: streamStateSchema,
  session_id: z.number().int().positive().nullable(), // session of the current connection
  fps: z.number().positive(), // frames per second the sampler asks ffmpeg for
  connected_at: z.iso.datetime({ offset: true }).nullable(), // first frame of this connection
  last_frame_at: z.iso.datetime({ offset: true }).nullable(),
  // Counters since the API started (all connections together).
  counts: z.object({
    received: z.number().int().nonnegative(), // JPEGs ffmpeg gave us
    stored: z.number().int().nonnegative(), // ingest kept the frame
    dropped: z.number().int().nonnegative(), // ingest dropped it (unrecoverable or duplicate)
    already_stored: z.number().int().nonnegative(), // identical bytes seen before
    dropped_busy: z.number().int().nonnegative(), // skipped because the previous frame was still in ingest
    errors: z.number().int().nonnegative(), // ingest threw (vision or database down…)
  }),
  last_error: z.string().nullable(),
});

/** @typedef {z.infer<typeof streamStatusSchema>} StreamStatus */

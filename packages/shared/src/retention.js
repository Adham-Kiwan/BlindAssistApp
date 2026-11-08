import { z } from 'zod';

// Retention (D-024, D-034): frames older than RETENTION_MINUTES (by captured_at) are deleted,
// rows and files. These schemas describe the replies of /api/retention and DELETE /api/data.

/** One retention run: when it ran, the cutoff it used, how many frames it deleted. */
export const retentionRunSchema = z.object({
  at: z.iso.datetime({ offset: true }),
  cutoff: z.iso.datetime({ offset: true }), // frames captured before this moment were deleted
  deleted: z.number().int().nonnegative(),
});

/** Reply of GET /api/retention: the settings and the last run (null before the first one). */
export const retentionStatusSchema = z.object({
  retention_minutes: z.number().int().positive(),
  interval_seconds: z.number().int().positive(),
  last_run: retentionRunSchema.nullable(),
});

/**
 * Body of POST /api/retention/settings (D-059). At most one day, because the rule is to keep only
 * what is needed. Strict, so a typo in the key is refused instead of being ignored.
 */
export const retentionSettingsSchema = z
  .object({
    retention_minutes: z.number().int().min(1).max(1440),
  })
  .strict();

/** Reply of DELETE /api/data ("delete all now"): how many sessions and frames were removed. */
export const deleteAllResultSchema = z.object({
  sessions: z.number().int().nonnegative(),
  frames: z.number().int().nonnegative(),
});

/** @typedef {z.infer<typeof retentionRunSchema>} RetentionRun */

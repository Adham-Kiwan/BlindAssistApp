import { z } from 'zod';
import { vlmProviderSchema } from '@blindassist/shared';

// All settings come from environment variables (set in docker-compose.yml / .env).
// Zod checks them once at startup, so a missing or malformed value stops the API
// immediately with a clear message instead of failing later in a confusing way.
const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().startsWith('postgres://'),
  VISION_URL: z.url().default('http://vision:8000'),
  FRAMES_DIR: z.string().min(1).default('/data/frames'),
  RETENTION_MINUTES: z.coerce.number().int().positive().default(60),
  // How often the retention job runs (D-034). Frames can outlive RETENTION_MINUTES by at most this.
  RETENTION_INTERVAL_SECONDS: z.coerce.number().int().positive().default(60),
  // Semantic search drops frames whose CLIP similarity to the query is below this (D-032; calibrated:
  // right matches scored 0.261–0.296 on the fixtures, wrong ones at most 0.218).
  SEMANTIC_MIN_SIMILARITY: z.coerce.number().min(-1).max(1).default(0.24),
  // Live stream (P3-T03, D-037): where MediaMTX re-serves the phone's video, and how many frames per
  // second the sampler takes from it. Vision needs up to ~1 s per kept frame, so more than a few is waste.
  MEDIAMTX_RTSP_URL: z.string().startsWith('rtsp://').default('rtsp://mediamtx:8554'),
  SAMPLE_FPS: z.coerce.number().positive().max(5).default(1),
  // Start the sampler in eco mode (D-038, D-059). Not z.coerce.boolean(): that turns any non-empty
  // string into true, so ECO_MODE=false would switch eco mode on.
  ECO_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // Which AI service answers questions (D-009).
  VLM_PROVIDER: vlmProviderSchema.default('mock'),
  // Assistant retrieval (P6-T03). A frame found only by its picture must be at least this similar
  // to the question to count as evidence. Same value as the search cutoff by default; kept separate
  // so the assistant can be made stricter than the Search tab without changing the search.
  ASK_MIN_SIMILARITY: z.coerce.number().min(-1).max(1).default(0.24),
  // A live question ("what is in front of me?") uses the newest stored frame of the stream if it is
  // at most this old. Dedupe stores nothing while the scene stays the same, so this is not 2 s.
  LIVE_MAX_AGE_SECONDS: z.coerce.number().int().positive().default(120),
});

/** @typedef {z.infer<typeof envSchema>} Config */

/** @type {Config} */
export const config = envSchema.parse(process.env);

import { z } from 'zod';

// All settings come from environment variables (set in docker-compose.yml / .env).
// Zod checks them once at startup, so a missing or malformed value stops the API
// immediately with a clear message instead of failing later in a confusing way.
const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().startsWith('postgres://'),
  VISION_URL: z.url().default('http://vision:8000'),
  FRAMES_DIR: z.string().min(1).default('/data/frames'),
  RETENTION_MINUTES: z.coerce.number().int().positive().default(60),
});

/** @typedef {z.infer<typeof envSchema>} Config */

/** @type {Config} */
export const config = envSchema.parse(process.env);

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
  // 0.27 since D-088: on the real capture, blurry frames matched never-filmed things at 0.24–0.27.
  ASK_MIN_SIMILARITY: z.coerce.number().min(-1).max(1).default(0.27),
  // A live question ("what is in front of me?") uses the newest stored frame of the stream if it is
  // at most this old. Dedupe stores nothing while the scene stays the same, so this is not 2 s.
  LIVE_MAX_AGE_SECONDS: z.coerce.number().int().positive().default(120),
  // Provider settings (P6-T04..T06). Keys may be empty: only the selected provider needs its key,
  // and a missing key is reported when a question is asked, not at startup, so `mock` needs none.
  GEMINI_API_KEY: z.string().default(''),
  // A named stable model (D-063): the "gemini-flash-latest" alias pointed at an overloaded preview
  // model that answered 503 on the free tier.
  GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  ANTHROPIC_API_KEY: z.string().default(''),
  CLAUDE_MODEL: z.string().min(1).default('claude-haiku-5-5'),
  OPENAI_COMPAT_URL: z.string().default(''), // e.g. https://openrouter.ai/api/v1 (ends before /chat)
  OPENAI_COMPAT_KEY: z.string().default(''),
  OPENAI_COMPAT_MODEL: z.string().default(''),
  // Base URLs: only changed by the smoke check, which points them at a fake server on the Mac.
  GEMINI_BASE_URL: z.url().default('https://generativelanguage.googleapis.com'),
  ANTHROPIC_BASE_URL: z.url().default('https://api.anthropic.com'),
  // Guardrails (P6-T08): an answer the model rates below this confidence becomes "I'm not sure".
  ASK_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.5),
  // Free-tier protection (P6-T11, D-063): each AI call gives up after this long, and at most
  // VLM_MAX_RPM calls (retries included) start in any 60-second window. The Gemini free tier allows
  // 5 per minute (seen in AI Studio, D-064); 4 leaves one spare because Google's minute and ours
  // need not line up.
  VLM_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
  VLM_MAX_RPM: z.coerce.number().int().min(1).default(4),
  // Proactive warnings (P8-T02, D-075). Same strict true/false check as ECO_MODE. When false the
  // hazard scores are still computed by vision, but nothing is spoken.
  HAZARD_ALERTS: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  // The same kind of warning is not repeated within this many seconds.
  HAZARD_COOLDOWN_SECONDS: z.coerce.number().int().positive().default(30),
});

/** @typedef {z.infer<typeof envSchema>} Config */

/** @type {Config} */
export const config = envSchema.parse(process.env);

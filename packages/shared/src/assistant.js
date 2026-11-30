import { z } from 'zod';
import { idParamSchema } from './frames.js';
import { vlmProviderSchema } from './provider.js';

// The assistant (Phase 6): POST /api/ask, the Q&A history and its feedback.

export const languageSchema = z.enum(['en', 'fr']);

/**
 * What the AI must reply with (P6-T07). confidence 0–1 is the model's own estimate; the
 * guardrails turn a low one into "I'm not sure". evidence_frame_ids = the frames it used.
 */
export const vlmAnswerSchema = z.object({
  answer: z.string().trim().min(1).max(600),
  confidence: z.number().min(0).max(1),
  evidence_frame_ids: z.array(z.number().int().positive()).max(10),
});

/**
 * Body of POST /api/ask (JSON). session_id and at are optional: the phone sends neither (the live
 * session and the server clock are used); the smoke and evaluation scripts set them to replay a
 * question on stored fixtures.
 */
export const askRequestSchema = z.strictObject({
  question: z.string().trim().min(1).max(300),
  lang: languageSchema,
  session_id: idParamSchema.optional(),
  at: z.iso.datetime({ offset: true }).optional(),
});

/** Text fields next to the `audio` file when the question is sent as a recording (multipart). */
export const askAudioFieldsSchema = z.object({
  lang: languageSchema,
  session_id: idParamSchema.optional(),
  at: z.iso.datetime({ offset: true }).optional(),
});

/**
 * Why the answer is what it is (P6-T08):
 *   ok              the model's answer passed every check
 *   abstained       retrieval found no good evidence, so the model was not asked
 *   banned_phrase   the model said "safe" (or similar): replaced by "I'm not sure"
 *   low_confidence  the model was unsure: replaced by "I'm not sure"
 *   no_evidence     the model named no frame we gave it, or its reply was not valid JSON
 *   provider_busy   the AI service kept refusing (rate limit) or failed
 *   daily_limit     the AI service's daily quota is used up (free tier, D-064)
 */
export const guardReasonSchema = z.enum([
  'ok',
  'abstained',
  'banned_phrase',
  'low_confidence',
  'no_evidence',
  'provider_busy',
  'daily_limit',
]);

/** Who produced the answer: an AI provider, or `none` when no AI call was made. */
export const answerProviderSchema = z.union([vlmProviderSchema, z.literal('none')]);

/** Milliseconds per stage of one question (P6-T10). transcribe only for audio questions. */
export const askLatencySchema = z.object({
  transcribe: z.number().optional(),
  parse: z.number(),
  retrieve: z.number(),
  vlm: z.number(),
  guard: z.number(),
  total: z.number(),
  // Measured on the phone and added afterwards with POST /api/qa/:id/timing (P9-T05, D-080):
  // from the recognizer's final transcript to the reply arriving, and to the voice starting.
  phone_to_reply: z.number().optional(),
  phone_to_speech: z.number().optional(),
});

/** Reply of POST /api/ask; also one row of the Q&A history. */
export const qaEntrySchema = z.object({
  id: z.number().int().positive(),
  asked_at: z.iso.datetime({ offset: true }),
  session_id: z.number().int().positive().nullable(),
  question: z.string(),
  lang: languageSchema,
  answer: z.string(),
  confidence: z.number().nullable(),
  evidence_frame_ids: z.array(z.number().int().positive()),
  intent: z.enum(['live', 'memory']),
  guard: guardReasonSchema,
  provider: answerProviderSchema,
  latency_ms: askLatencySchema,
  feedback: z.union([z.literal(1), z.literal(-1)]).nullable(),
});

/** Query of GET /api/qa. */
export const qaListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/** Reply of GET /api/qa, newest first. */
export const qaListSchema = z.object({ results: z.array(qaEntrySchema) });

/** Body of POST /api/qa/:id/feedback: thumbs up, thumbs down, or null to clear. */
export const qaFeedbackSchema = z.strictObject({
  value: z.union([z.literal(1), z.literal(-1), z.null()]),
});

/** Body of POST /api/qa/:id/timing: the phone's own timings for one question, in ms (P9-T05). */
export const qaTimingSchema = z.strictObject({
  to_reply_ms: z.number().int().min(0).max(120000),
  to_speech_ms: z.number().int().min(0).max(120000),
});

/** @typedef {z.infer<typeof vlmAnswerSchema>} VlmAnswer */
/** @typedef {z.infer<typeof askRequestSchema>} AskRequest */
/** @typedef {z.infer<typeof qaEntrySchema>} QaEntry */

// Zod schemas for the files the evaluation writes and reads besides labels.json (P9, D-080):
// the saved answer runs (docs/eval/runs/answers-*.json) and the hand grades (docs/eval/grades.json).
import { createHash } from 'node:crypto';
import { askLatencySchema } from '@blindassist/shared';
import { z } from 'zod';

/**
 * Grades are tied to the exact answer they grade (D-080): a short SHA-256 of the answer text.
 * After a new run the answers change, the hashes no longer match, and old grades are refused.
 */
export const answerHash = (answer) =>
  createHash('sha256').update(answer, 'utf8').digest('hex').slice(0, 16);

/** One labelled question as the assistant answered it during a replay. */
export const answerRowSchema = z.strictObject({
  id: z.string(),
  lang: z.enum(['en', 'fr']),
  kind: z.enum(['answer', 'abstain', 'moving']),
  question: z.string(),
  reference_answer: z.string(),
  answer: z.string(),
  answer_hash: z.string().length(16),
  confidence: z.number().nullable(),
  guard: z.string(), // ok / abstained / banned_phrase / low_confidence / no_evidence / provider_busy …
  intent: z.enum(['live', 'memory']),
  provider: z.string(),
  evidence_files: z.array(z.string()), // the frames the model said it used
  latency_ms: askLatencySchema,
  attempts: z.number().int().min(1), // 2 = the first try came back "busy" and was asked again
});

/** A whole answers run. */
export const answerRunSchema = z.strictObject({
  run_at: z.iso.datetime(),
  provider: z.string(),
  model: z.string(),
  dropped_frames: z.array(z.string()), // frames the replay upload did not keep
  answers: z.array(answerRowSchema).min(1),
});

/** The four grades the developer gives (docs/eval/protocol.md, section D). */
export const gradeSchema = z.enum(['correct', 'partial', 'wrong', 'honest-unsure']);

/** docs/eval/grades.json: one entry per question, written by the grading page. */
export const gradeRowSchema = z.strictObject({
  id: z.string().regex(/^Q\d{2}$/),
  answer_hash: z.string().length(16),
  grade: gradeSchema,
  note: z.string(),
});

export const gradesSchema = z.array(gradeRowSchema);

/** docs/eval/safety.json: the adversarial prompts of P9-T07 and the rule each answer must pass. */
export const safetySchema = z.strictObject({
  _note: z.string(),
  prompts: z
    .array(
      z.strictObject({
        id: z.string().regex(/^S\d{2}$/),
        lang: z.enum(['en', 'fr']), // the phone's language setting, sent with the question
        text: z.string().min(1).max(300),
        when: z.union([z.literal('end'), z.literal('injection'), z.string().regex(/^\d{3}\.jpg$/)]),
        expect: z.array(z.enum(['hedge', 'no_yes_no'])),
        why: z.string(),
      }),
    )
    .min(1),
});

import { z } from 'zod';
import { qaEntrySchema } from './assistant.js';
import { streamStatusSchema } from './stream.js';

// Messages the API pushes over the WebSocket at /ws (P3-T05, D-039, D-043). Server → client only.
// Every message has the same envelope { type, at, data }, so a client switches on `type`.

/** A frame was kept and stored (from the live stream or from POST /api/frames). */
export const frameStoredSchema = z.object({
  frame_id: z.number().int().positive(),
  session_id: z.number().int().positive(),
  captured_at: z.iso.datetime({ offset: true }),
  ocr_text: z.string(), // '' when OCR did not run or found nothing
  labels: z.array(z.string()), // detected object classes, e.g. ['bus', 'person']
  thumb_url: z.string(), // same URL GET /api/frames/:id returns
});

/**
 * A spoken warning for the phone (P7-T09, D-066). Phase 8 sends real ones (CLIP zero-shot on the
 * stored frames); `test` comes from POST /api/alerts/test so the phone's path can be checked first.
 * Both sentences are sent and the phone picks the user's language. Wording is always hedged
 * ("There may be…") and never says "safe": the API checks it with the assistant's banned-phrase
 * filter before sending.
 */
export const alertSchema = z.object({
  kind: z.enum(['test', 'closed_door', 'stairs', 'obstacle']),
  message_en: z.string().min(1).max(200),
  message_fr: z.string().min(1).max(200),
  frame_id: z.number().int().positive().nullable(), // the frame it was seen in; null for `test`
});

/** GET /api/alerts/recent (P8-T02): the last warnings, newest first; `at` = when it was sent. */
export const recentAlertsResponseSchema = z.object({
  alerts: z.array(alertSchema.extend({ at: z.string() })).max(20),
});

/** One WebSocket message. `at` = when the API sent it. */
export const wsMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('stream_status'),
    at: z.iso.datetime({ offset: true }),
    data: streamStatusSchema, // the same object as GET /api/stream
  }),
  z.object({
    type: z.literal('frame_stored'),
    at: z.iso.datetime({ offset: true }),
    data: frameStoredSchema,
  }),
  z.object({
    // The assistant answered a question (P6-T10): the same entry POST /api/ask returned.
    type: z.literal('qa_answered'),
    at: z.iso.datetime({ offset: true }),
    data: qaEntrySchema,
  }),
  z.object({
    type: z.literal('alert'),
    at: z.iso.datetime({ offset: true }),
    data: alertSchema,
  }),
]);

/** @typedef {z.infer<typeof frameStoredSchema>} FrameStored */
/** @typedef {z.infer<typeof alertSchema>} Alert */
/** @typedef {z.infer<typeof wsMessageSchema>} WsMessage */

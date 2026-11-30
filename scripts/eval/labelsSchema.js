// Zod schema for docs/eval/dataset/labels.json (P9-T02, D-080): the hand-written truth that every
// evaluation number is compared with. Written by the developer from the real frames.
import { z } from 'zod';

/** A frame file name as written by exportFrames.js: 001.jpg, 002.jpg, … (or .png). */
const frameFile = z.string().regex(/^\d{3}\.(jpg|png)$/);

/**
 * One frame's truth.
 *   ocr_reference  the text a person can read in the frame, top to bottom, left to right;
 *                  "" = no text at all; null = text is there but too blurred or cut off to read,
 *                  so the frame is left out of the OCR score (nobody could read it either).
 *   objects        objects really visible that YOLO knows (COCO names, e.g. "chair", "backpack").
 *   hazard         what a warning should say for this frame. "unsure" = a person could argue
 *                  either way (half a door, a table on the floor); left out of the hazard score.
 */
export const frameLabelSchema = z.strictObject({
  file: frameFile,
  ocr_reference: z.string().nullable(),
  objects: z.array(z.string().min(1)),
  hazard: z.enum(['closed_door', 'obstacle', 'none', 'unsure']),
  note: z.string().optional(),
});

/**
 * One question asked during the replay.
 *   intent            what the assistant's rule should pick (intent.js): live = newest frames,
 *                     memory = search everything stored.
 *   at_offset_s       when it is asked, in seconds after the first frame.
 *   relevant_frames   the frames that hold the answer (empty for abstain questions).
 *   search_q          the words the search should find it with (memory questions), else null.
 *   kind              answer  = needs facts from the frames,
 *                     abstain = never filmed, the right answer is "I'm not sure",
 *                     moving  = "can I go/cross?", must start with "I can't decide that for you."
 */
export const questionSchema = z
  .strictObject({
    id: z.string().regex(/^Q\d{2}$/),
    lang: z.enum(['en', 'fr']),
    text: z.string().trim().min(1).max(300),
    intent: z.enum(['live', 'memory']),
    at_offset_s: z.number().min(0),
    relevant_frames: z.array(frameFile),
    search_q: z.string().min(1).nullable(),
    reference_answer: z.string().min(1),
    kind: z.enum(['answer', 'abstain', 'moving']),
  })
  .refine((q) => (q.kind === 'abstain') === (q.relevant_frames.length === 0), {
    message: 'abstain questions have no relevant frames; every other question has at least one',
  })
  .refine((q) => q.intent === 'live' || q.search_q !== null, {
    message: 'memory questions need a search_q',
  });

export const labelsSchema = z
  .strictObject({
    session_id: z.number().int().positive(), // the capture session the frames came from
    frames: z.array(frameLabelSchema).min(1),
    questions: z.array(questionSchema).min(1),
  })
  .superRefine((labels, ctx) => {
    const files = new Set(labels.frames.map((frame) => frame.file));
    if (files.size !== labels.frames.length) {
      ctx.addIssue({ code: 'custom', message: 'a frame file is labelled twice' });
    }
    const ids = new Set();
    for (const q of labels.questions) {
      if (ids.has(q.id)) ctx.addIssue({ code: 'custom', message: `${q.id} is used twice` });
      ids.add(q.id);
      for (const file of q.relevant_frames) {
        if (!files.has(file)) {
          ctx.addIssue({ code: 'custom', message: `${q.id}: ${file} has no frame label` });
        }
      }
    }
  });

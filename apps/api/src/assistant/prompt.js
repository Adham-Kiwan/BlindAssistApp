import { vlmAnswerSchema } from '@blindassist/shared';

// The prompt and the reading of the reply (P6-T07). One prompt for every provider, so a change in
// wording changes them all, and the evaluation compares providers on the same instructions.
//
// The prompt asks for the right behaviour (short, only from the images, never "safe", admit
// doubt), but the product rules are NOT trusted to the prompt: guardrails.js checks every reply.
// P9-T11 (D-089): the moving rule now also forbids advice after the description, and French
// answers are told to say « certain », never « sûr ».

/** The rules the model gets as its system prompt. Written in English; the answer language is set per question. */
const SYSTEM_RULES = `You are the eyes of a blind person. They ask a question; you answer from the camera frames given to you.
Rules:
- Use ONLY what is visible in the frames and in the text and object lists given with them. Never guess or use outside knowledge about the place.
- Answer in one or two short sentences, in plain words that sound natural when read aloud.
- Never say that something is safe, or that there is no danger, or that the person can cross or go ahead. You cannot judge safety. Describe what you see instead.
- If they ask whether they can walk, move, go through or cross: never answer yes or no, and never repeat their words ("you can walk", "safe"). Start with exactly "I can't decide that for you." (in French: "Je ne peux pas décider à votre place."), then describe what is ahead that matters for moving: doors (open or closed), steps, obstacles, people, vehicles. Only describe: never add advice or a conclusion such as "so I would not go this way", "crossing is not allowed" or "be careful"; the person decides. Your confidence is about that description.
- Never mention frame numbers or ids in the answer; they belong only in evidence_frame_ids.
- If the frames do not clearly show the answer, say that you are not sure. A wrong answer is worse than "I'm not sure".
- Do not identify people or describe faces. You may say that a person is present.
- Reply with JSON only: {"answer": string, "confidence": number from 0 to 1, "evidence_frame_ids": [ids of the frames you used]}.`;

const LANGUAGE_LINE = {
  en: 'Write the answer in English.',
  // « sûr » means both "sure" and "safe", so the banned-phrase filter replaces any answer that
  // contains it, even an honest « je ne suis pas sûr » (P9-T11 fix 4, D-089).
  fr: 'Write the answer in French. To say that you are not sure, write « je ne suis pas certain » (or « certaine »); never use the word « sûr » or « sûre », which also means safe.',
};

/**
 * The system prompt for one question.
 * @param {'en' | 'fr'} lang
 */
export function systemPrompt(lang) {
  return `${SYSTEM_RULES}\n${LANGUAGE_LINE[lang]}`;
}

/**
 * The text shown to the model just before a frame's image: its id (so the model can cite it), how
 * old it is, and what OCR and YOLO found on it (so small text the model cannot read is still there).
 * @param {{ id: number|string, captured_at: Date, ocr_text: string, objects: { label: string }[] }} frame
 * @param {Date} now
 */
export function frameLabel(frame, now) {
  const seconds = Math.max(0, Math.round((now.getTime() - frame.captured_at.getTime()) / 1000));
  const age = seconds < 90 ? `${seconds} seconds ago` : `${Math.round(seconds / 60)} minutes ago`;
  const text = frame.ocr_text?.trim()
    ? `Text read on it: "${frame.ocr_text.trim()}".`
    : 'No text read on it.';
  const labels = [...new Set((frame.objects ?? []).map((o) => o.label))];
  const objects = labels.length
    ? `Objects detected: ${labels.join(', ')}.`
    : 'No objects detected.';
  return `Frame ${frame.id}, seen ${age}. ${text} ${objects}`;
}

/**
 * Read the model's raw reply. Models sometimes wrap JSON in ```json fences or add a sentence
 * around it, so the first {...} block is taken. Anything that is not our shape → null, which the
 * guardrails turn into "I'm not sure" instead of crashing or speaking garbage.
 * @param {string} raw
 * @returns {import('@blindassist/shared').VlmAnswer | null}
 */
export function parseAnswer(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = vlmAnswerSchema.safeParse(JSON.parse(raw.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // not JSON at all
  }
}

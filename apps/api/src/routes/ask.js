import { performance } from 'node:perf_hooks';
import { Router } from 'express';
import multer from 'multer';
import { askAudioFieldsSchema, askRequestSchema, qaEntrySchema } from '@blindassist/shared';
import { askQuestion } from '../assistant/askQuestion.js';
import { ProviderHttpError } from '../assistant/providers/http.js';
import { transcribe, transcriptionAvailable } from '../assistant/transcribe.js';
import { insertQa } from '../db/qaRepo.js';
import { events } from '../events/bus.js';
import { HttpError } from '../http/errors.js';

// POST /api/ask — ask the assistant (P6-T09).
//   JSON      { question, lang, session_id?, at? }
//   multipart audio=<recording> + lang (+ session_id?, at?)  → transcribed by Gemini first
// Reply: the answer with its evidence, intent, guard reason, provider and per-stage timings.
export const askRouter = Router();

// The recording stays in memory and is dropped after the request: audio is never stored (CLAUDE.md).
// 2 MB is about a minute of compressed speech; a question is a few seconds.
const AUDIO_TYPES = /^audio\/(wav|x-wav|wave|mp4|m4a|x-m4a|aac|mpeg|mp3|webm|ogg|flac)$/;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, accept) => {
    if (AUDIO_TYPES.test(file.mimetype)) accept(null, true);
    else accept(new HttpError(400, `audio type not supported: ${file.mimetype}`));
  },
});

askRouter.post('/', upload.single('audio'), async (req, res) => {
  let input;
  let transcribeMs;
  if (req.file) {
    const fields = askAudioFieldsSchema.parse(req.body);
    if (!transcriptionAvailable())
      throw new HttpError(
        503,
        'audio questions need GEMINI_API_KEY in .env (speech-to-text fallback)',
      );
    const started = performance.now();
    let question;
    try {
      question = await transcribe(req.file.buffer, req.file.mimetype, fields.lang);
    } catch (error) {
      if (error instanceof ProviderHttpError && error.daily)
        throw new HttpError(
          503,
          "transcription failed: today's free Gemini limit is used up (try again tomorrow)",
        );
      if (error instanceof ProviderHttpError)
        throw new HttpError(503, `transcription failed: ${error.message}`);
      throw error;
    }
    transcribeMs = Math.round(performance.now() - started);
    if (!question) throw new HttpError(422, 'no words were understood in the recording');
    input = { ...fields, question };
  } else {
    input = askRequestSchema.parse(req.body); // empty/too long question, wrong lang → 400
  }

  const result = await askQuestion({
    question: input.question,
    lang: input.lang,
    sessionId: input.session_id,
    at: input.at,
  });
  if (transcribeMs !== undefined) {
    // The transcription happened before askQuestion started its clock, so add it to the total too.
    const { total, ...stages } = result.latency_ms;
    result.latency_ms = { transcribe: transcribeMs, ...stages, total: total + transcribeMs };
  }
  // Every answer is logged (P6-T10), then announced so the dashboard history updates by itself.
  const entry = qaEntrySchema.parse(await insertQa(result));
  events.emit('qa_answered', entry);
  res.json(entry);
});

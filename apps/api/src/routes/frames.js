import { Router } from 'express';
import multer from 'multer';
import { frameSchema, idParamSchema, ingestFieldsSchema } from '@blindassist/shared';
import { getFrame } from '../db/framesRepo.js';
import { getSession } from '../db/sessionsRepo.js';
import { HttpError } from '../http/errors.js';
import { ingestFrame } from '../ingest/ingestFrame.js';
import { readFrameFile } from '../storage/frameFiles.js';

// /api/frames — upload a frame (ingest) and read stored frames back.
export const framesRouter = Router();

const ALLOWED_TYPES = ['image/jpeg', 'image/png'];

// The upload is kept in memory (a frame is ~50 KB) and capped at 10 MB, like the vision service (D-028).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, accept) => {
    if (ALLOWED_TYPES.includes(file.mimetype)) accept(null, true);
    else accept(new HttpError(400, `image must be JPEG or PNG, got ${file.mimetype}`));
  },
});

framesRouter.post('/', upload.single('image'), async (req, res) => {
  if (!req.file) throw new HttpError(400, 'multipart field "image" is required');
  const fields = ingestFieldsSchema.parse(req.body);
  if (!(await getSession(fields.session_id))) throw new HttpError(404, 'session not found');

  const result = await ingestFrame({
    sessionId: fields.session_id,
    capturedAt: fields.captured_at ? new Date(fields.captured_at) : new Date(),
    image: req.file.buffer,
    mimeType: req.file.mimetype,
  });
  res.status(result.status === 'stored' ? 201 : 200).json(result);
});

/** Look up a frame by the `:id` URL parameter or answer 404. */
async function frameOr404(req) {
  const row = await getFrame(idParamSchema.parse(req.params.id));
  if (!row) throw new HttpError(404, 'frame not found');
  return row;
}

framesRouter.get('/:id', async (req, res) => {
  const row = await frameOr404(req);
  // frameSchema only keeps the fields it lists, so the internal file paths are never sent out.
  res.json(
    frameSchema.parse({
      ...row,
      captured_at: row.captured_at.toISOString(),
      image_url: `/api/frames/${row.id}/image`,
      thumb_url: `/api/frames/${row.id}/thumb`,
    }),
  );
});

framesRouter.get('/:id/image', async (req, res) => {
  const row = await frameOr404(req);
  res
    .type(row.image_path.endsWith('.png') ? 'image/png' : 'image/jpeg')
    .send(await readFrameFile(row.image_path));
});

framesRouter.get('/:id/thumb', async (req, res) => {
  const row = await frameOr404(req);
  res.type('image/jpeg').send(await readFrameFile(row.thumb_path));
});

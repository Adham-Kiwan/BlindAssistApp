// Replay the dataset into the running app (P9-T03, D-080): upload every labelled frame to a fresh
// session, with the same time gaps as when it was filmed, so search and questions see exactly what
// they would have seen live. Used by retrieval.js, answers.js and safety.js.
//
// The frames go through the normal upload path (POST /api/frames → vision service → database), so
// OCR, objects and picture embeddings are computed again by the current code. That is what makes
// a later fix (for example the OCR gate, D-084) show up in the numbers without filming again.
import { readFile } from 'node:fs/promises';
import { ingestResultSchema, sessionSchema } from '@blindassist/shared';
import { labelsSchema } from './labelsSchema.js';

const FRAMES_DIR = new URL('../../docs/eval/dataset/frames/', import.meta.url);
/** The replayed session ends this many seconds before "now", so every `at` is in the past. */
const END_MARGIN_S = 10;

/**
 * @param {{
 *   api: string,
 *   labels: import('zod').infer<typeof import('./labelsSchema.js').labelsSchema>,
 *   offsets: Record<string, number>,   // file → seconds after the first frame (frames.json)
 * }} input
 * @returns {Promise<{
 *   sessionId: number,
 *   startMs: number,                  // the replayed time of the first frame
 *   frameIdByFile: Map<string, number>,
 *   fileByFrameId: Map<number, string>,
 *   dropped: { file: string, reason: string }[],
 * }>}
 */
export async function seedDataset({ api, labels, offsets }) {
  const lastOffset = Math.max(
    ...labels.frames.map((f) => offsets[f.file]),
    ...labels.questions.map((q) => q.at_offset_s),
  );
  // Place the whole recording in the recent past: the last frame or question lands END_MARGIN_S ago.
  const startMs = Date.now() - (lastOffset + END_MARGIN_S) * 1000;

  const label = `eval-${new Date().toISOString().slice(0, 10)}`;
  const created = await fetch(`${api}/api/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ label, source: 'upload' }),
  });
  if (!created.ok) throw new Error(`POST /api/sessions → ${created.status}`);
  const sessionId = sessionSchema.parse(await created.json()).id;

  const frameIdByFile = new Map();
  const dropped = [];
  // One at a time and in order: the vision service compares each frame with the previous ones
  // (duplicate check), exactly as during the real recording.
  for (const frame of labels.frames) {
    const form = new FormData();
    const bytes = await readFile(new URL(frame.file, FRAMES_DIR));
    const type = frame.file.endsWith('.png') ? 'image/png' : 'image/jpeg';
    form.set('image', new Blob([bytes], { type }), frame.file);
    form.set('session_id', String(sessionId));
    form.set('captured_at', new Date(startMs + offsets[frame.file] * 1000).toISOString());
    const res = await fetch(`${api}/api/frames`, { method: 'POST', body: form });
    if (!res.ok) throw new Error(`upload ${frame.file} → ${res.status} ${await res.text()}`);
    const result = ingestResultSchema.parse(await res.json());
    if (result.status === 'dropped') dropped.push({ file: frame.file, reason: result.drop_reason });
    else frameIdByFile.set(frame.file, result.frame_id);
  }
  const fileByFrameId = new Map([...frameIdByFile].map(([file, id]) => [id, file]));
  return { sessionId, startMs, frameIdByFile, fileByFrameId, dropped };
}

/** Delete the replayed session (its frames go with it). */
export async function deleteSeeded(api, sessionId) {
  const res = await fetch(`${api}/api/sessions/${sessionId}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(`DELETE session ${sessionId} → ${res.status}`);
}

/** Read labels.json (validated) and the capture offsets from frames.json. */
export async function loadDataset() {
  const dataset = new URL('../../docs/eval/dataset/', import.meta.url);
  const labels = labelsSchema.parse(
    JSON.parse(await readFile(new URL('labels.json', dataset), 'utf8')),
  );
  const captured = JSON.parse(await readFile(new URL('frames.json', dataset), 'utf8'));
  const offsets = Object.fromEntries(captured.frames.map((f) => [f.file, f.offset_s]));
  return { labels, offsets };
}

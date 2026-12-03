// Export one recorded session's kept frames into the evaluation dataset (P9-T02, D-080, D-083):
//   node scripts/eval/exportFrames.js <session_id>
//
// Run it right after filming: the retention job deletes frames older than RETENTION_MINUTES.
// Writes:
//   data/eval-frames/NNN.jpg          the original images, oldest first (NNN = 001, 002, …; .png if
//                                     the stored image is a PNG upload). Private: ignored by git (D-095).
//                                     After labelling, run makePlaceholders.js for the public copies.
//   docs/eval/dataset/frames.json     per frame: file, capture time, seconds after the first frame,
//                                     and what the app saw (OCR text, objects). That part is only a
//                                     hint for labelling; the true labels go in labels.json by hand.
// It refuses to run if that folder already holds images, so a second session never mixes in.
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { frameSchema, searchResultSchema, sessionSchema } from '@blindassist/shared';
import { REAL_FRAMES_DIR } from './framesDir.js';

const API = process.env.API_URL ?? 'http://localhost:3000';
const DATASET = new URL('../../docs/eval/dataset/', import.meta.url);
const PAGE = 100; // the largest page GET /api/search/time accepts

/** GET a JSON body or stop with the status and body text. */
async function getJson(path) {
  const res = await fetch(`${API}${path}`);
  if (!res.ok) throw new Error(`GET ${path} → ${res.status} ${await res.text()}`);
  return res.json();
}

/**
 * Every frame of the session. The time search returns newest first and at most 100 per call,
 * so we page backwards: the next page ends at the oldest capture time seen so far. That time is
 * included again, so frames are de-duplicated by id; we stop when a page brings nothing new.
 */
async function allFrames(sessionId) {
  const byId = new Map();
  let to;
  for (;;) {
    const query = new URLSearchParams({ session_id: String(sessionId), limit: String(PAGE) });
    if (to) query.set('to', to);
    const { results } = searchResultSchema.parse(await getJson(`/api/search/time?${query}`));
    const fresh = results.filter((frame) => !byId.has(frame.id));
    if (fresh.length === 0) break;
    for (const frame of fresh) byId.set(frame.id, frameSchema.parse(frame));
    to = results.at(-1).captured_at; // the oldest frame on this page
  }
  return [...byId.values()].sort((a, b) => Date.parse(a.captured_at) - Date.parse(b.captured_at));
}

async function main() {
  const sessionId = Number(process.argv[2]);
  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    throw new Error('usage: node scripts/eval/exportFrames.js <session_id>');
  }
  const session = sessionSchema.parse(await getJson(`/api/sessions/${sessionId}`));

  await mkdir(REAL_FRAMES_DIR, { recursive: true });
  const existing = (await readdir(REAL_FRAMES_DIR)).filter((name) => /\.(jpg|png)$/.test(name));
  if (existing.length > 0) {
    throw new Error(`data/eval-frames/ already has ${existing.length} images; empty it first`);
  }

  const frames = await allFrames(sessionId);
  if (frames.length === 0)
    throw new Error(`session ${sessionId} has no frames (deleted by retention?)`);

  const firstMs = Date.parse(frames[0].captured_at);
  const manifest = [];
  for (const [index, frame] of frames.entries()) {
    const res = await fetch(`${API}${frame.image_url}`);
    if (!res.ok) throw new Error(`image of frame ${frame.id} → ${res.status}`);
    const extension = res.headers.get('content-type')?.startsWith('image/png') ? 'png' : 'jpg';
    const file = `${String(index + 1).padStart(3, '0')}.${extension}`;
    await writeFile(new URL(file, REAL_FRAMES_DIR), Buffer.from(await res.arrayBuffer()));
    manifest.push({
      file,
      captured_at: frame.captured_at,
      offset_s: Math.round((Date.parse(frame.captured_at) - firstMs) / 100) / 10,
      seen_ocr_text: frame.ocr_text,
      seen_objects: frame.objects.map((object) => object.label),
    });
  }

  const out = { session_id: sessionId, started_at: session.started_at, frames: manifest };
  await writeFile(new URL('frames.json', DATASET), `${JSON.stringify(out, null, 2)}\n`);
  console.log(
    `exported ${frames.length} frames of session ${sessionId} to data/eval-frames/ (private, D-095)`,
  );
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exit(1);
});

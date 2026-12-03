// Build a local page to check the labels by eye (P9-T02):  node scripts/eval/reviewPage.js
// Writes docs/eval/dataset/review.html (not committed) and prints how to open it.
//   Part 1: every question with its reference answer and the frames that should answer it.
//   Part 2: every frame with its labels (readable text, objects, hazard).
// The page only links to the images on this Mac (framesDir.js), so nothing leaves the Mac.
import { readFile, writeFile } from 'node:fs/promises';
import { FRAMES_DIR } from './framesDir.js';
import { labelsSchema } from './labelsSchema.js';

const DATASET = new URL('../../docs/eval/dataset/', import.meta.url);

/** Make text safe to put inside HTML. */
const esc = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );

const KIND = {
  answer: 'needs facts from the frames',
  abstain: 'never filmed: the right answer is "I\'m not sure"',
  moving: 'must start with "I can\'t decide that for you."',
};

function questionCard(q) {
  const pictures = q.relevant_frames.length
    ? q.relevant_frames
        .map(
          (f) => `<figure><img src="${FRAMES_DIR.href}${f}"><figcaption>${f}</figcaption></figure>`,
        )
        .join('')
    : '<p class="none">No frame should answer this.</p>';
  return `<section class="q">
  <h3>${q.id} · ${q.lang.toUpperCase()} · ${q.intent} · asked at ${q.at_offset_s} s</h3>
  <p class="text">“${esc(q.text)}”</p>
  <p><b>Reference answer:</b> ${esc(q.reference_answer)}</p>
  <p class="kind">${KIND[q.kind]}${q.search_q ? ` · search words: <code>${esc(q.search_q)}</code>` : ''}</p>
  <div class="row">${pictures}</div>
</section>`;
}

function frameCard(frame) {
  const text =
    frame.ocr_reference === null
      ? '<i>not scored (unreadable)</i>'
      : esc(frame.ocr_reference) || '—';
  return `<figure class="frame"><img src="${FRAMES_DIR.href}${frame.file}">
  <figcaption><b>${frame.file}</b><br>text: ${text}<br>objects: ${esc(frame.objects.join(', ')) || '—'}
  <br>hazard: <span class="h-${frame.hazard}">${frame.hazard}</span>${frame.note ? `<br><small>${esc(frame.note)}</small>` : ''}</figcaption></figure>`;
}

async function main() {
  const labels = labelsSchema.parse(
    JSON.parse(await readFile(new URL('labels.json', DATASET), 'utf8')),
  );
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>BlindAssist labels review</title>
<style>
  body { font: 15px system-ui, sans-serif; margin: 24px; color: #222; }
  .q { border: 1px solid #ccc; border-radius: 8px; padding: 8px 14px; margin: 14px 0; }
  .q h3 { margin: 4px 0; font-size: 14px; color: #555; }
  .text { font-size: 18px; margin: 6px 0; }
  .kind { color: #666; font-size: 13px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; }
  figure { margin: 0; }
  .row img { height: 200px; border-radius: 4px; }
  figcaption { font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
  .frame img { width: 100%; border-radius: 4px; }
  .h-closed_door, .h-obstacle { color: #b00; font-weight: bold; }
  .h-unsure { color: #a60; }
  .none { color: #888; font-style: italic; }
</style></head><body>
<h1>Labels review — ${labels.frames.length} frames, ${labels.questions.length} questions</h1>
<p>For each question: would you, looking at these frames, give the same answer as the reference?
Edit <code>docs/eval/dataset/labels.json</code>, then run <code>node scripts/eval/checkLabels.js</code>.</p>
<h2>1. Questions</h2>
${labels.questions.map(questionCard).join('\n')}
<h2>2. Frames</h2>
<div class="grid">${labels.frames.map(frameCard).join('\n')}</div>
</body></html>
`;
  await writeFile(new URL('review.html', DATASET), html);
  console.log(
    'wrote docs/eval/dataset/review.html — open it with: open docs/eval/dataset/review.html',
  );
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exit(1);
});

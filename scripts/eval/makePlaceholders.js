// Draw one placeholder picture per labelled frame (D-095):  node scripts/eval/makePlaceholders.js
// The real photos are private (see framesDir.js). Each placeholder shows what labels.json says about the
// real frame: the same sign text, a door, a backpack, a chair or a bed. So a fresh clone can run the demo
// slideshow and `make eval MOCK=1`. The published results were measured on the real photos, not on these.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { labelsSchema } from './labelsSchema.js';
import { PLACEHOLDER_FRAMES_DIR } from './framesDir.js';

const LABELS = new URL('../../docs/eval/dataset/labels.json', import.meta.url);
const WIDTH = 480; // the size the phone sends
const HEIGHT = 640;
// The printed signs of the recording. "AT 3 PM" is last: it is the meeting sign with its top cut off.
const SIGNS =
  /PUSH TO OPEN|EXIT|CAUTION|DANGER|KEEP OUT|DO NOT CROSS|STOP|MEETING AT 3 PM|RÉUNION À 15 H|BUREAU 7|ROOM 12|SORTIE|TIREZ|AT 3 PM/g;

/** A white sheet of paper with its text, at most two words per line. */
function sheet(text, x, y) {
  const words = text.split(' ');
  const lines = [];
  while (words.length > 0) lines.push(words.splice(0, 2).join(' '));
  const rows = lines.map(
    (line, i) =>
      `<text x="${x + 130}" y="${y + 85 + i * 50 - (lines.length - 1) * 20}" font-size="38" text-anchor="middle">${line}</text>`,
  );
  return `<rect x="${x}" y="${y}" width="260" height="160" fill="#fafafa" stroke="#999"/>${rows.join('')}`;
}

const DOOR =
  '<rect x="70" y="20" width="340" height="560" fill="#9a6233" stroke="#5b3717" stroke-width="10"/>' +
  '<rect x="345" y="330" width="45" height="12" rx="6" fill="#ddd"/>';

const OBJECTS = {
  backpack:
    '<rect x="150" y="330" width="180" height="230" rx="60" fill="#4b5563"/>' +
    '<rect x="175" y="450" width="130" height="80" rx="16" fill="#374151"/>' +
    '<path d="M210 335 q30 -50 60 0" fill="none" stroke="#374151" stroke-width="12"/>',
  chair:
    '<path d="M120 430 H360 M140 260 V620 M340 260 V620" stroke="#c9b78a" stroke-width="18" fill="none"/>',
  bed:
    '<rect x="60" y="380" width="380" height="130" rx="14" fill="#8fa8c8"/>' +
    '<rect x="75" y="345" width="120" height="60" rx="20" fill="#fff"/>' +
    '<path d="M60 320 V600 M440 440 V600" stroke="#333" stroke-width="14"/>',
};

/** The scene as SVG. `index` moves and tints it, so neighbours are not dropped as duplicates. */
function scene(frame, index) {
  const shiftX = ((index * 37) % 70) - 35;
  const shiftY = ((index * 23) % 50) - 25;
  const wall = `hsl(${(index * 47) % 360} 14% ${72 + ((index * 5) % 14)}%)`;
  const signs = frame.ocr_reference?.match(SIGNS) ?? [];
  const things = frame.objects.map((name) => OBJECTS[name] ?? '').join('');
  const papers = signs.map((text, i) => sheet(text, 110, 90 + i * 200)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" font-family="Arial" font-weight="bold">
    <rect width="100%" height="100%" fill="${wall}"/>
    <rect y="${540 + shiftY}" width="100%" height="200" fill="#7c6a58"/>
    <rect x="${(index * 61) % 380}" y="${(index * 29) % 200}" width="90" height="70" fill="#5f7f8f"/>
    <g transform="translate(${shiftX} ${shiftY})">${frame.hazard === 'closed_door' ? DOOR : ''}${things}${papers}</g>
  </svg>`;
}

const labels = labelsSchema.parse(JSON.parse(await readFile(LABELS, 'utf8')));
await mkdir(PLACEHOLDER_FRAMES_DIR, { recursive: true });
for (const [index, frame] of labels.frames.entries()) {
  const picture = await sharp(Buffer.from(scene(frame, index)))
    .jpeg({ quality: 80 })
    .toBuffer();
  await writeFile(new URL(frame.file, PLACEHOLDER_FRAMES_DIR), picture);
}
console.log(`drew ${labels.frames.length} placeholders in docs/eval/dataset/frames/`);

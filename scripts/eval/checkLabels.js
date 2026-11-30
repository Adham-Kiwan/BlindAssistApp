// Check docs/eval/dataset/labels.json (P9-T02):  node scripts/eval/checkLabels.js
//   1. it matches labelsSchema (types, ids, abstain rules, every relevant frame is labelled),
//   2. every labelled frame file exists on disk and every frame on disk is labelled,
//   3. each question's intent is what the assistant's own rule (intent.js) decides,
//      so a replayed question takes the path the label says.
// Prints a short summary. Exit code 0 = all good, 1 = something is wrong (each problem listed).
import { readdir, readFile } from 'node:fs/promises';
import { classifyIntent } from '../../apps/api/src/assistant/intent.js';
import { labelsSchema } from './labelsSchema.js';

const DATASET = new URL('../../docs/eval/dataset/', import.meta.url);

async function main() {
  const raw = JSON.parse(await readFile(new URL('labels.json', DATASET), 'utf8'));
  const parsed = labelsSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      console.error(`FAIL ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    }
    process.exit(1);
  }
  const labels = parsed.data;
  const problems = [];

  const onDisk = (await readdir(new URL('frames/', DATASET))).filter((n) => /\.(jpg|png)$/.test(n));
  const labelled = new Set(labels.frames.map((frame) => frame.file));
  for (const file of onDisk) if (!labelled.has(file)) problems.push(`${file} is not labelled`);
  for (const file of labelled) if (!onDisk.includes(file)) problems.push(`${file} is missing`);

  for (const q of labels.questions) {
    // Time phrases ("a minute ago") are not used in this dataset, so no time window is passed.
    const { intent } = classifyIntent(q.text, q.lang, null);
    if (intent !== q.intent)
      problems.push(`${q.id}: labelled ${q.intent}, intent.js says ${intent}`);
  }

  for (const problem of problems) console.error(`FAIL ${problem}`);
  if (problems.length > 0) process.exit(1);

  const count = (list, key) =>
    Object.entries(Object.groupBy(list, (item) => item[key]))
      .map(([value, items]) => `${value} ${items.length}`)
      .join(', ');
  console.log(
    `PASS labels.json: ${labels.frames.length} frames, ${labels.questions.length} questions`,
  );
  console.log(`  frames:    ${count(labels.frames, 'hazard')}`);
  console.log(
    `  OCR:       ${labels.frames.filter((f) => f.ocr_reference).length} frames with text`,
  );
  console.log(
    `  questions: ${count(labels.questions, 'lang')} | ${count(labels.questions, 'intent')}`,
  );
  console.log(`             ${count(labels.questions, 'kind')}`);
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exit(1);
});

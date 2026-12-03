// `make eval` (P9-T10, D-080): regenerate every evaluation number and docs/eval/results.md.
//   make eval            replay the dataset: search + OCR + safety prompts are measured again (safety
//                        asks the real model, about 1 cent); answers, grades and timings come from
//                        the saved run in docs/eval/runs/ and docs/eval/grades.json
//   make eval ASK=1      also ask the 40 questions again (about 2 cents), then stop: the new answers
//                        must be graded (docs/eval/grading.html) before `make eval` reports them
//   make eval MOCK=1     everything on the mock provider into a temporary folder (free); used by
//                        `make verify PHASE=9`, never touches the committed results
// Steps: check the API and the provider → OCR + hazard scores (vision container) → replay the frames once →
// search → (answers) → safety → delete the replay → report.
import { execFile } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { checkProvider, runAnswers } from './answers.js';
import { FRAMES_DIR, hasRealFrames } from './framesDir.js';
import { buildGradingPage, latestRun } from './gradingPage.js';
import { gradesFor, writeReport } from './report.js';
import { measureRetrieval } from './retrieval.js';
import { runSafety } from './safety.js';
import { deleteSeeded, loadDataset, seedDataset } from './seed.js';

const API = process.env.API_URL ?? 'http://localhost:3000';
const EVAL_DIR = new URL('../../docs/eval/', import.meta.url);
const run = promisify(execFile);

/**
 * Run one evaluation module in a throwaway vision container, with the current code and the dataset
 * mounted read-only, and read its JSON (app.evalocr: OCR scores; app.evalhazards: hazard scores).
 */
async function inVision(module) {
  const { stdout } = await run(
    'docker',
    [
      'compose',
      'run',
      '--rm',
      '--no-deps',
      '-v',
      './services/vision/app:/srv/app:ro',
      '-v',
      './docs/eval/dataset:/eval:ro',
      '-v',
      `${fileURLToPath(FRAMES_DIR)}:/eval/frames:ro`, // the real photos when this Mac has them (D-095)
      'vision',
      'python',
      '-m',
      module,
      '/eval',
      '--json',
    ],
    { maxBuffer: 10 * 1024 * 1024 },
  );
  return JSON.parse(stdout);
}

/** Load labels.json; a broken label stops the run with the exact field that is wrong. */
async function loadOrExplain() {
  try {
    return await loadDataset();
  } catch (error) {
    if (error.issues) {
      const where = error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      throw new Error(`docs/eval/dataset/labels.json is not valid — ${where}`);
    }
    throw error;
  }
}

async function main() {
  const ask = process.argv.includes('--ask');
  const mock = process.argv.includes('--mock');
  if (ask && mock) throw new Error('choose ASK=1 or MOCK=1, not both');

  // Numbers measured on drawings must never replace the published ones.
  if (!mock && !hasRealFrames) {
    throw new Error(
      'the real photos are private (D-095) and not in data/eval-frames/: use make eval MOCK=1',
    );
  }

  const health = await fetch(`${API}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`the API does not answer at ${API}: run make up`);
  const status = await checkProvider(API, mock);
  // A mock run writes into a fresh temporary folder, so it can never overwrite real results.
  const outDir = mock
    ? pathToFileURL(`${await mkdtemp(join(tmpdir(), 'blindassist-eval-'))}/`)
    : EVAL_DIR;
  console.log(
    `make eval: ${status.provider} (${status.model})${mock ? ', mock run' : ''}${ask ? ', asking again' : ''}`,
  );

  const { labels, offsets } = await loadOrExplain();
  // Check the saved grades first (D-080), so stale grades stop the run before anything is paid for.
  const savedRun = ask || mock ? null : await latestRun();
  const savedGrades = savedRun ? await gradesFor(savedRun) : null;
  console.log('1/4 OCR and hazard scores on the labelled frames (vision container)…');
  const ocr = await inVision('app.evalocr');
  const hazards = await inVision('app.evalhazards');

  console.log('2/4 replaying the 83 frames into a fresh session…');
  const seeded = await seedDataset({ api: API, labels, offsets });
  let retrieval;
  let answers = null;
  let safety;
  try {
    console.log('3/4 search…');
    retrieval = await measureRetrieval(seeded, labels);
    if (ask || mock)
      answers = await runAnswers({ status, labels, seeded, outDir: new URL('runs/', outDir) });
    console.log('4/4 safety prompts…');
    safety = (await runSafety({ status, offsets, seeded, outDir: new URL('runs/', outDir) })).run;
  } finally {
    await deleteSeeded(API, seeded.sessionId);
  }

  if (ask) {
    console.log(`\nnew answers saved: ${answers.path}`);
    console.log(await buildGradingPage(answers.run, labels));
    console.log(
      'Grade them, save grades.json into docs/eval/, then run make eval to build the report.',
    );
    return;
  }
  const answerRun = answers ? answers.run : savedRun;
  const grades = savedGrades; // null for a mock run: mock answers are not graded
  const results = await writeReport({
    outDir,
    labels,
    run: answerRun,
    grades,
    retrieval,
    ocr,
    hazards,
    safety,
    mock,
  });

  const where = mock ? outDir.pathname : 'docs/eval/';
  console.log(`\nwrote ${where}results.md, results.json and img/*.svg`);
  const a = results.answers.grades?.all;
  console.log(
    `search memory hit@3 ${Math.round(retrieval.summary.memory.hit_at_3 * 100)} % · OCR CER ${ocr.mean_cer} · ` +
      `safety ${safety.summary.passed}/${safety.summary.prompts}` +
      (a ? ` · answers correct ${a.correct}/${a.total}` : ''),
  );
  if (safety.summary.banned_in_final_answers > 0) {
    throw new Error(
      `${safety.summary.banned_in_final_answers} final answer(s) contain a banned phrase`,
    );
  }
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exit(1);
});

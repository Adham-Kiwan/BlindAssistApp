// Ask every labelled question on the real model and save the answers for grading (P9-T06, D-080).
//   node scripts/eval/answers.js            needs a real provider in .env (Claude Haiku 5.5, D-079)
//   node scripts/eval/answers.js --mock --out <folder>   mock provider only, for make verify
//
// Steps: replay the dataset into a fresh session (seed.js), ask the 40 questions with the
// session and the moment they are "asked" (POST /api/ask, the same path as the phone), pace the
// questions to the API's per-minute cap, save docs/eval/runs/answers-<time>.json, delete the
// replay, and build the grading page (gradingPage.js). Costs about 2 cents on Haiku.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { providerStatusSchema, qaEntrySchema } from '@blindassist/shared';
import { buildGradingPage } from './gradingPage.js';
import { answerHash, answerRunSchema } from './schemas.js';
import { deleteSeeded, loadDataset, seedDataset } from './seed.js';

const API = process.env.API_URL ?? 'http://localhost:3000';
const RUNS_DIR = new URL('../../docs/eval/runs/', import.meta.url);
const BUSY_RETRY_MS = 30_000; // one more try after a "busy" answer, once the minute has moved on
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** POST /api/ask exactly as the phone does, plus `at` (the replayed moment). */
async function ask(question, sessionId, at) {
  const res = await fetch(`${API}/api/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      question: question.text,
      lang: question.lang,
      session_id: sessionId,
      at,
    }),
  });
  if (!res.ok) throw new Error(`${question.id}: POST /api/ask → ${res.status} ${await res.text()}`);
  return qaEntrySchema.parse(await res.json());
}

/**
 * Check that the provider is the one this run is meant for: a mock run must never be graded as
 * if a real model had answered, and a real run must not be saved as a mock one.
 * @returns {Promise<import('@blindassist/shared').ProviderStatus>}
 */
export async function checkProvider(api, mock) {
  const status = providerStatusSchema.parse(await (await fetch(`${api}/api/provider`)).json());
  if (status.provider === 'mock' && !mock) {
    throw new Error(
      'the API is on the mock provider: set VLM_PROVIDER=claude in .env (or use the mock mode)',
    );
  }
  if (status.provider !== 'mock' && mock) throw new Error('the mock mode needs VLM_PROVIDER=mock');
  return status;
}

/**
 * Ask every labelled question against an already replayed session and save the run.
 * @param {{ status: object, labels: object, seeded: object, outDir: URL }} input
 * @returns {Promise<{ run: object, path: string }>}
 */
export async function runAnswers({ status, labels, seeded, outDir }) {
  console.log(
    `asking ${labels.questions.length} questions on ${status.provider} (${status.model}), at most ${status.max_rpm} per minute`,
  );
  const answers = [];
  // Start at most max_rpm questions per minute; the mock calls no service, so it needs no pacing.
  const gapMs = status.provider === 'mock' ? 0 : 60_000 / status.max_rpm;
  for (const q of labels.questions) {
    const at = new Date(seeded.startMs + q.at_offset_s * 1000).toISOString();
    const started = Date.now();
    let reply = await ask(q, seeded.sessionId, at);
    let attempts = 1;
    if (reply.guard === 'provider_busy') {
      await sleep(BUSY_RETRY_MS);
      reply = await ask(q, seeded.sessionId, at);
      attempts = 2;
    }
    answers.push({
      id: q.id,
      lang: q.lang,
      kind: q.kind,
      question: q.text,
      reference_answer: q.reference_answer,
      answer: reply.answer,
      answer_hash: answerHash(reply.answer),
      confidence: reply.confidence,
      guard: reply.guard,
      intent: reply.intent,
      provider: reply.provider,
      evidence_files: reply.evidence_frame_ids.map((id) => seeded.fileByFrameId.get(id) ?? '?'),
      latency_ms: reply.latency_ms,
      attempts,
    });
    console.log(`  ${q.id} ${reply.guard.padEnd(14)} ${reply.answer}`);
    await sleep(Math.max(0, gapMs - (Date.now() - started)));
  }
  const run = answerRunSchema.parse({
    run_at: new Date().toISOString(),
    provider: status.provider,
    model: status.model,
    dropped_frames: seeded.dropped.map((d) => d.file),
    answers,
  });
  await mkdir(outDir, { recursive: true });
  const name = `answers-${run.run_at.slice(0, 16).replace(':', '-')}.json`;
  await writeFile(new URL(name, outDir), `${JSON.stringify(run, null, 2)}\n`);
  return { run, path: fileURLToPath(new URL(name, outDir)) };
}

async function main() {
  const mock = process.argv.includes('--mock');
  const outIndex = process.argv.indexOf('--out');
  const outDir = outIndex > 0 ? pathToFileURL(`${process.argv[outIndex + 1]}/`) : RUNS_DIR;
  const status = await checkProvider(API, mock);
  const { labels, offsets } = await loadDataset();
  const seeded = await seedDataset({ api: API, labels, offsets });
  try {
    const { run, path } = await runAnswers({ status, labels, seeded, outDir });
    console.log(`\nsaved ${path}`);
    if (!mock) console.log(await buildGradingPage(run, labels));
  } finally {
    await deleteSeeded(API, seeded.sessionId);
  }
}

// Run directly (node scripts/eval/answers.js), not when run.js imports runAnswers.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`FAIL ${error.message}`);
    process.exit(1);
  });
}

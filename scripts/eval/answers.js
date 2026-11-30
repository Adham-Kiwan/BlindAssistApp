// Ask every labelled question on the real model and save the answers for grading (P9-T06, D-080).
//   node scripts/eval/answers.js            needs a real provider in .env (Claude Haiku 5.5, D-079)
//   node scripts/eval/answers.js --mock --out <folder>   mock provider only, for make verify
//
// Steps: replay the dataset into a fresh session (seed.js), ask the 40 questions with the
// session and the moment they are "asked" (POST /api/ask, the same path as the phone), pace the
// questions to the API's per-minute cap, save docs/eval/runs/answers-<time>.json, delete the
// replay, and build the grading page (gradingPage.js). Costs about 2 cents on Haiku.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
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

async function main() {
  const mock = process.argv.includes('--mock');
  const outIndex = process.argv.indexOf('--out');
  const outDir = outIndex > 0 ? new URL(`file://${process.argv[outIndex + 1]}/`) : RUNS_DIR;

  const status = providerStatusSchema.parse(await (await fetch(`${API}/api/provider`)).json());
  // A mock run must never be graded as if a real model had answered, and the other way round.
  if (status.provider === 'mock' && !mock) {
    throw new Error(
      'the API is on the mock provider: set VLM_PROVIDER=claude in .env (or pass --mock)',
    );
  }
  if (status.provider !== 'mock' && mock) throw new Error('--mock needs VLM_PROVIDER=mock');
  console.log(
    `asking on ${status.provider} (${status.model}), at most ${status.max_rpm} per minute`,
  );

  const { labels, offsets } = await loadDataset();
  const seeded = await seedDataset({ api: API, labels, offsets });
  const answers = [];
  try {
    const gapMs = 60_000 / status.max_rpm; // start at most max_rpm questions per minute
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
      console.log(`${q.id} ${reply.guard.padEnd(14)} ${reply.answer}`);
      await sleep(Math.max(0, gapMs - (Date.now() - started)));
    }
  } finally {
    await deleteSeeded(API, seeded.sessionId);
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
  console.log(`\nsaved ${fileURLToPath(new URL(name, outDir))}`);
  if (!mock) console.log(await buildGradingPage(run, labels));
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exit(1);
});

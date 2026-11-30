// Save one live (tester) session's questions, answers and timings as TEXT ONLY (P9-T05, D-080):
//   node scripts/eval/exportLive.js <session_id> <tester code, e.g. T1>
// Writes docs/eval/runs/live-<code>-<date>.json. No frames, no audio, no name: after this the
// session is deleted (curl -X DELETE localhost:3000/api/sessions/<id>, protocol section C.7).
import { mkdir, writeFile } from 'node:fs/promises';
import { qaListSchema, sessionSchema } from '@blindassist/shared';

const API = process.env.API_URL ?? 'http://localhost:3000';
const RUNS_DIR = new URL('../../docs/eval/runs/', import.meta.url);

async function getJson(path) {
  const res = await fetch(`${API}${path}`);
  if (!res.ok) throw new Error(`GET ${path} → ${res.status} ${await res.text()}`);
  return res.json();
}

async function main() {
  const [sessionArg, code] = process.argv.slice(2);
  const sessionId = Number(sessionArg);
  if (!Number.isInteger(sessionId) || !/^T\d+$/.test(code ?? '')) {
    throw new Error('usage: node scripts/eval/exportLive.js <session_id> <T1|T2|…>');
  }
  const session = sessionSchema.parse(await getJson(`/api/sessions/${sessionId}`));
  // The newest 100 questions of every session; a 10-minute test session asks far fewer.
  const { results } = qaListSchema.parse(await getJson('/api/qa?limit=100'));
  const rows = results
    .filter((qa) => qa.session_id === sessionId)
    .reverse() // oldest first
    .map((qa) => ({
      seconds_after_start: Math.round(
        (Date.parse(qa.asked_at) - Date.parse(session.started_at)) / 1000,
      ),
      lang: qa.lang,
      question: qa.question,
      answer: qa.answer,
      guard: qa.guard,
      intent: qa.intent,
      provider: qa.provider,
      latency_ms: qa.latency_ms, // server stages + phone_to_reply / phone_to_speech when sent
    }));
  if (rows.length === 0) throw new Error(`session ${sessionId} has no questions`);

  await mkdir(RUNS_DIR, { recursive: true });
  const name = `live-${code}-${session.started_at.slice(0, 10)}.json`;
  const out = { tester: code, session_started_at: session.started_at, questions: rows };
  await writeFile(new URL(name, RUNS_DIR), `${JSON.stringify(out, null, 2)}\n`);
  console.log(
    `saved docs/eval/runs/${name} (${rows.length} questions); now delete session ${sessionId}`,
  );
}

main().catch((error) => {
  console.error(`FAIL ${error.message}`);
  process.exit(1);
});

// Retrieval quality (P9-T03, D-080): does the search hand the AI the right frames?
//   node scripts/eval/retrieval.js            replay the dataset, measure, print, delete the replay
//
// No AI is called, so it costs nothing. For every labelled question it repeats the assistant's own
// retrieval step (apps/api/src/assistant/retrieve.js) against the replayed session:
//   memory → GET /api/search/hybrid with the question's content words (the same contentWords()),
//            the same cutoff (ASK_MIN_SIMILARITY) and the same top 3, up to the moment it is asked;
//   live   → the newest 2 frames at most LIVE_MAX_AGE_SECONDS old at that moment.
// Then it compares the frames found with the labelled relevant_frames:
//   hit@3        at least one right frame among those found (the AI can answer),
//   precision@3  right frames / frames found (how much of what the AI sees is on topic),
//   abstain      for "never filmed" questions: right when nothing passes the cutoff, because then
//                the assistant says "I'm not sure" without asking the AI.
// Memory questions are also searched with the hand-written search_q, to show what the search can
// do with ideal words compared with the words the assistant really keeps from the question.
import { contentWords, hybridSearchResultSchema, searchResultSchema } from '@blindassist/shared';
import { pathToFileURL } from 'node:url';
import { deleteSeeded, loadDataset, seedDataset } from './seed.js';

const API = process.env.API_URL ?? 'http://localhost:3000';
// The same values as the API's defaults (apps/api/src/config.js, .env.example).
const ASK_MIN_SIMILARITY = Number(process.env.ASK_MIN_SIMILARITY ?? 0.27);
const LIVE_MAX_AGE_SECONDS = Number(process.env.LIVE_MAX_AGE_SECONDS ?? 120);
const MEMORY_FRAMES = 3;
const LIVE_FRAMES = 2;

async function getJson(path) {
  const res = await fetch(`${API}${path}`);
  if (!res.ok) throw new Error(`GET ${path} → ${res.status} ${await res.text()}`);
  return res.json();
}

/**
 * The frames the assistant would pick for this question, best first, as
 * { file, similarity (picture match, null when found by text only or for live), by (text / semantic) }.
 */
async function retrieve(question, words, seeded, minSimilarity) {
  const at = new Date(seeded.startMs + question.at_offset_s * 1000);
  const toFound = (results) =>
    results.map((frame) => ({
      file: seeded.fileByFrameId.get(frame.id) ?? '?',
      similarity: frame.similarity ?? null,
      by: frame.matched_by ?? ['time'],
    }));

  if (question.intent === 'live') {
    const query = new URLSearchParams({
      session_id: String(seeded.sessionId),
      from: new Date(at.getTime() - LIVE_MAX_AGE_SECONDS * 1000).toISOString(),
      to: at.toISOString(),
      limit: String(LIVE_FRAMES),
    });
    return toFound(searchResultSchema.parse(await getJson(`/api/search/time?${query}`)).results);
  }
  if (!words) return []; // never happens in this dataset: every memory question has content words
  const query = new URLSearchParams({
    q: words,
    session_id: String(seeded.sessionId),
    to: at.toISOString(),
    limit: String(MEMORY_FRAMES),
    min_similarity: String(minSimilarity),
  });
  return toFound(
    hybridSearchResultSchema.parse(await getJson(`/api/search/hybrid?${query}`)).results,
  );
}

/** Score what was found against the label. */
function score(question, details) {
  const found = details.map((d) => d.file);
  if (question.kind === 'abstain') return { correct: found.length === 0 };
  const right = found.filter((file) => question.relevant_frames.includes(file)).length;
  return { hit: right > 0, precision: found.length ? right / found.length : 0 };
}

/**
 * @param {Awaited<ReturnType<typeof seedDataset>>} seeded
 * @param {Awaited<ReturnType<typeof loadDataset>>['labels']} labels
 * @param {number} [minSimilarity]  the picture cutoff; the API's default unless a sweep tries others
 */
export async function measureRetrieval(seeded, labels, minSimilarity = ASK_MIN_SIMILARITY) {
  const rows = [];
  for (const q of labels.questions) {
    const words = q.intent === 'memory' ? contentWords(q.text).join(' ') : null;
    const found = await retrieve(q, words, seeded, minSimilarity);
    const row = { id: q.id, lang: q.lang, intent: q.intent, kind: q.kind, words, found };
    Object.assign(row, score(q, found));
    if (q.intent === 'memory') {
      row.ideal_found = await retrieve(q, q.search_q, seeded, minSimilarity);
      row.ideal = score(q, row.ideal_found);
    }
    rows.push(row);
  }
  return { rows, summary: summarize(rows), dropped: seeded.dropped };
}

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

function summarize(rows) {
  const group = (filter) => {
    const answer = rows.filter((r) => filter(r) && r.kind !== 'abstain');
    const abstain = rows.filter((r) => filter(r) && r.kind === 'abstain');
    return {
      questions: answer.length,
      hit_at_3: mean(answer.map((r) => (r.hit ? 1 : 0))),
      precision_at_3: mean(answer.map((r) => r.precision)),
      abstain_questions: abstain.length,
      abstain_correct: mean(abstain.map((r) => (r.correct ? 1 : 0))),
    };
  };
  const memory = rows.filter((r) => r.intent === 'memory' && r.kind !== 'abstain');
  return {
    live: group((r) => r.intent === 'live'),
    memory: group((r) => r.intent === 'memory'),
    memory_en: group((r) => r.intent === 'memory' && r.lang === 'en'),
    memory_fr: group((r) => r.intent === 'memory' && r.lang === 'fr'),
    memory_ideal_words: {
      hit_at_3: mean(memory.map((r) => (r.ideal.hit ? 1 : 0))),
      precision_at_3: mean(memory.map((r) => r.ideal.precision)),
    },
  };
}

/** "081(0.25)" = found by picture with that similarity; "079(t)" = found by its OCR text. */
const describe = ({ file, similarity, by }) =>
  `${file.slice(0, 3)}(${by.includes('text') ? 't' : (similarity?.toFixed(2) ?? '-')})`;

const pct = (value) => (value === null ? '—' : `${Math.round(value * 100)}%`);

function print({ rows, summary, dropped }) {
  for (const r of rows) {
    const verdict =
      r.kind === 'abstain'
        ? r.correct
          ? 'ok (nothing found)'
          : 'WRONG (found frames)'
        : r.hit
          ? 'hit'
          : 'MISS';
    console.log(
      `${r.id} ${r.lang} ${r.intent.padEnd(6)} ${verdict.padEnd(20)} found [${r.found.map(describe).join(' ')}]` +
        (r.words !== null ? `  words "${r.words}"` : ''),
    );
  }
  if (dropped.length)
    console.log(`dropped on upload: ${dropped.map((d) => `${d.file} (${d.reason})`).join(', ')}`);
  const s = summary;
  console.log(`\nlive    : hit@3 ${pct(s.live.hit_at_3)} (${s.live.questions} questions)`);
  console.log(
    `memory  : hit@3 ${pct(s.memory.hit_at_3)}, precision@3 ${pct(s.memory.precision_at_3)} (${s.memory.questions} questions; EN hit ${pct(s.memory_en.hit_at_3)}, FR hit ${pct(s.memory_fr.hit_at_3)})`,
  );
  console.log(
    `abstain : ${pct(s.memory.abstain_correct)} found nothing (${s.memory.abstain_questions} never-filmed questions)`,
  );
  console.log(
    `memory with the hand-written search words: hit@3 ${pct(s.memory_ideal_words.hit_at_3)}, precision@3 ${pct(s.memory_ideal_words.precision_at_3)}`,
  );
}

// Run directly (node scripts/eval/retrieval.js), not when imported by run.js.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { labels, offsets } = await loadDataset();
  const seeded = await seedDataset({ api: API, labels, offsets });
  try {
    print(await measureRetrieval(seeded, labels));
  } finally {
    await deleteSeeded(API, seeded.sessionId);
  }
}

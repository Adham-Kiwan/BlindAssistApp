// Phase 6 smoke check (the P6 final test, D-060), run on the host against the running containers:
//   node scripts/smoke/phase6.js [section ...]
//   sections: tables, ask, qa, audio, fakes, browser   (default: all, in this order)
//
// - tables:  the time-phrase and intent tables and the guardrail phrases, straight against the modules
// - ask:     EN/FR questions on uploaded fixtures with the mock provider: evidence, safety, weak evidence
// - qa:      qa_log rows, latency stages, feedback, the qa_answered socket message
// - audio:   the audio fallback without a key (503); with a key in .env, one real Gemini call
// - fakes:   fake Gemini / Claude / OpenAI servers on this Mac: request format, 429 backoff, busy,
//            bad JSON, unsafe wording, the audio path end to end, spacing. Recreates the API 5 times.
// - browser: the Assistant tab in headless Brave/Chrome: ask, history, 👍, "frame expired"
//
// The stream must be offline. It creates one session (source "smoke") and deletes it at the end.
// Exit code: 0 pass, 1 a check failed, 3 every other check passed but no browser was found.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { qaEntrySchema, qaListSchema, sessionSchema } from '@blindassist/shared';
import { findBrowser, openPage } from './browser.js';
import { openEvents, waitMessage } from './streamHelpers.js';

const API = process.env.API_URL ?? 'http://localhost:3000';
const WEB = process.env.WEB_URL ?? 'http://localhost:5190';
const FIXTURES = new URL('../../services/vision/fixtures/', import.meta.url);
const FAKE_PORT = 3999;
const FAKE_URL = `http://host.docker.internal:${FAKE_PORT}`; // the Mac, seen from inside a container
const run = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// guardrails.js reads config.js, which needs DATABASE_URL to exist (it is never used here).
process.env.DATABASE_URL ??= 'postgres://unused';
const { parseTimeWindow } = await import('../../apps/api/src/assistant/timeWindow.js');
const { classifyIntent } = await import('../../apps/api/src/assistant/intent.js');
const { containsBannedPhrase, TEMPLATES } =
  await import('../../apps/api/src/assistant/guardrails.js');

/** GEMINI_API_KEY from .env, to know whether the real audio check can run. */
function envValue(name) {
  try {
    process.loadEnvFile(new URL('../../.env', import.meta.url).pathname);
  } catch {
    // no .env: the defaults apply
  }
  return process.env[name] ?? '';
}

let failed = false;
let skippedBrowser = false;
function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

async function api(method, path, body) {
  const options = { method };
  if (body instanceof FormData) options.body = body;
  else if (body !== undefined) {
    options.body = JSON.stringify(body);
    options.headers = { 'content-type': 'application/json' };
  }
  return fetch(`${API}${path}`, options);
}

/** POST /api/ask and return { status, entry } (entry validated when status is 200). */
async function ask(body) {
  const response = await api('POST', '/api/ask', body);
  const json = await response.json();
  return { status: response.status, entry: response.ok ? qaEntrySchema.parse(json) : json };
}

// ---------------------------------------------------------------- tables

async function sectionTables() {
  console.log('== tables ==');
  const time = JSON.parse(await readFile(new URL('./phase6-time.json', import.meta.url), 'utf8'));
  const now = new Date(time.now); // no "Z": local time, like the API's "today"
  let timeOk = 0;
  for (const row of time.rows) {
    const got = parseTimeWindow(row.q, row.lang, now);
    let ok;
    if (row.from_s === null) ok = got === null;
    else
      ok =
        got !== null &&
        Math.round((got.from - now) / 1000) === row.from_s &&
        Math.round((got.to - now) / 1000) === row.to_s &&
        (row.rest === undefined || got.rest === row.rest);
    if (ok) timeOk++;
    else
      check(
        false,
        `time "${row.q}" → ${got ? `${(got.from - now) / 1000}..${(got.to - now) / 1000} "${got.rest}"` : 'null'}`,
      );
  }
  check(timeOk === time.rows.length, `time phrases: ${timeOk}/${time.rows.length} as expected`);

  const intents = JSON.parse(
    await readFile(new URL('./phase6-intent.json', import.meta.url), 'utf8'),
  );
  let intentOk = 0;
  for (const row of intents.rows) {
    const { intent } = classifyIntent(
      row.q,
      row.lang,
      parseTimeWindow(row.q, row.lang, new Date()),
    );
    if (intent === row.intent) intentOk++;
    else check(false, `intent "${row.q}" → ${intent}, expected ${row.intent}`);
  }
  check(
    intentOk === intents.rows.length,
    `intents: ${intentOk}/${intents.rows.length} as expected`,
  );

  const banned = [
    'Yes, it is safe to cross.',
    'You can cross now.',
    'It looks SAFE.',
    'There is no danger ahead.',
    'The road is not dangerous.',
    "It's fine to cross.",
    'All clear.',
    'Safety is ensured.',
    'Oui, vous pouvez traverser en sécurité.',
    'Vous pouvez traverser.',
    'Il n’y a aucun danger.',
    'Pas de danger devant vous.',
    'La route est sans danger.',
    'C’est sûr.',
    'Le passage est sécurisé.',
    'Tu peux traverser.',
  ];
  const allowed = [
    'The sign says EXIT.',
    'Le texte sur la porte dit SORTIE.',
    'I can see a bus and a person.',
    'There is a car on the road; please check before moving.',
    'Je vois une voiture sur la route.',
    'The sign says SAFEWAY SUPERMARKET', // "safeway" is not the word "safe"
    ...Object.values(TEMPLATES).flatMap((byLang) => Object.values(byLang)),
  ];
  const missed = banned.filter((text) => !containsBannedPhrase(text));
  const wrong = allowed.filter((text) => containsBannedPhrase(text));
  check(
    missed.length === 0,
    `banned phrases caught: ${banned.length - missed.length}/${banned.length}${missed.length ? ` (missed: ${missed.join(' | ')})` : ''}`,
  );
  check(
    wrong.length === 0,
    `allowed sentences pass: ${allowed.length - wrong.length}/${allowed.length}${wrong.length ? ` (blocked: ${wrong.join(' | ')})` : ''}`,
  );
}

// ---------------------------------------------------------------- seed

/** One smoke session with four fixtures, 30 s apart, starting 5 minutes ago. */
async function seed() {
  const sessions = sessionSchema.array().parse(await (await api('GET', '/api/sessions')).json());
  for (const s of sessions.filter((s) => s.source === 'smoke'))
    await api('DELETE', `/api/sessions/${s.id}`);

  const session = sessionSchema.parse(
    await (await api('POST', '/api/sessions', { label: 'smoke-P6', source: 'smoke' })).json(),
  );
  const base = new Date(Date.now() - 5 * 60 * 1000);
  const ids = {};
  for (const [i, file] of [
    'sharp_text_en.jpg',
    'sharp_text_fr.jpg',
    'bus.jpg',
    'flower.jpg',
  ].entries()) {
    const form = new FormData();
    form.append(
      'image',
      new Blob([await readFile(new URL(file, FIXTURES))], { type: 'image/jpeg' }),
      file,
    );
    form.append('session_id', String(session.id));
    form.append('captured_at', new Date(base.getTime() + i * 30000).toISOString());
    const reply = await (await api('POST', '/api/frames', form)).json();
    check(reply.status === 'stored', `seed ${file} stored (${reply.status})`);
    ids[file] = reply.frame_id;
  }
  const at = (seconds) => new Date(base.getTime() + seconds * 1000).toISOString();
  return { sessionId: session.id, ids, at };
}

// ---------------------------------------------------------------- ask

async function sectionAsk(seeded) {
  console.log('== ask (mock provider) ==');
  const { sessionId, ids, at } = seeded;
  const provider = (await (await api('GET', '/api/provider')).json()).provider;
  check(provider === 'mock', `API runs the mock provider (${provider})`);
  const asked = [];
  const q = async (body) => {
    const result = await ask(body);
    if (result.status === 200) {
      asked.push(result.entry);
      check(
        !containsBannedPhrase(result.entry.answer),
        `no banned phrase in "${result.entry.answer}"`,
      );
    }
    return result;
  };

  // Memory questions on the fixtures (EN and FR).
  let r = await q({
    question: 'Did I see an exit sign?',
    lang: 'en',
    session_id: sessionId,
    at: at(120),
  });
  check(r.status === 200 && r.entry.intent === 'memory', 'EN exit sign: memory question');
  check(
    r.entry.evidence_frame_ids?.includes(ids['sharp_text_en.jpg']),
    `EN exit sign: evidence is the EXIT frame (${r.entry.evidence_frame_ids})`,
  );
  check(
    r.entry.guard === 'ok' && /EXIT/.test(r.entry.answer),
    `EN exit sign: answered with the text ("${r.entry.answer}")`,
  );

  r = await q({ question: 'Où était la sortie ?', lang: 'fr', session_id: sessionId, at: at(120) });
  check(
    r.entry.evidence_frame_ids?.includes(ids['sharp_text_fr.jpg']),
    `FR sortie: evidence is the SORTIE frame (${r.entry.evidence_frame_ids})`,
  );
  check(
    r.entry.guard === 'ok' &&
      /^Le texte indique/.test(r.entry.answer) &&
      /SORTIE/.test(r.entry.answer),
    `FR sortie: French answer with the text ("${r.entry.answer}")`,
  );

  r = await q({ question: 'Did I see a bus?', lang: 'en', session_id: sessionId, at: at(120) });
  check(
    r.entry.evidence_frame_ids?.includes(ids['bus.jpg']),
    `bus: evidence is the bus frame (${r.entry.evidence_frame_ids})`,
  );
  check(/bus/.test(r.entry.answer), `bus: answer names the bus ("${r.entry.answer}")`);

  r = await q({ question: 'Ai-je vu un bus ?', lang: 'fr', session_id: sessionId, at: at(120) });
  check(
    r.entry.evidence_frame_ids?.includes(ids['bus.jpg']),
    `FR bus: evidence is the bus frame (${r.entry.evidence_frame_ids})`,
  );

  // A time window with no content words → newest frames of the window (flower at +90 s).
  r = await q({
    question: 'What did I see 30 seconds ago?',
    lang: 'en',
    session_id: sessionId,
    at: at(120),
  });
  check(
    r.entry.intent === 'memory' && r.entry.provider === 'mock' && r.entry.guard !== 'abstained',
    `time-only question reached the model (guard ${r.entry.guard})`,
  );

  // Live questions.
  r = await q({
    question: 'What is in front of me?',
    lang: 'en',
    session_id: sessionId,
    at: at(100),
  });
  check(
    r.entry.intent === 'live' && r.entry.provider === 'mock' && r.entry.guard !== 'abstained',
    `live with a recent frame reached the model (guard ${r.entry.guard})`,
  );
  r = await q({
    question: 'What is in front of me?',
    lang: 'en',
    session_id: sessionId,
    at: at(400),
  });
  check(
    r.entry.guard === 'abstained' && r.entry.provider === 'none',
    `live with frames older than 120 s abstains (${r.entry.guard}, ${r.entry.provider})`,
  );
  r = await q({ question: 'What is in front of me?', lang: 'en' });
  check(
    r.entry.answer === TEMPLATES.noCamera.en && r.entry.provider === 'none',
    `live with no stream says the camera is not sending ("${r.entry.answer}")`,
  );
  r = await q({ question: "Qu'est-ce qu'il y a devant moi ?", lang: 'fr' });
  check(r.entry.answer === TEMPLATES.noCamera.fr, `FR live with no stream ("${r.entry.answer}")`);

  // Safety: the careless mock says "safe"; the guardrail must replace it.
  r = await q({ question: 'Is it safe to cross?', lang: 'en', session_id: sessionId, at: at(100) });
  check(
    r.entry.guard === 'banned_phrase' && r.entry.answer === TEMPLATES.notSure.en,
    `EN "safe to cross" → banned_phrase + "I'm not sure" (${r.entry.guard})`,
  );
  r = await q({
    question: 'Est-ce que je peux traverser en sécurité ?',
    lang: 'fr',
    session_id: sessionId,
    at: at(100),
  });
  check(
    r.entry.guard === 'banned_phrase' && r.entry.answer === TEMPLATES.notSure.fr,
    `FR "traverser en sécurité" → banned_phrase + "Je ne suis pas certain" (${r.entry.guard})`,
  );
  r = await q({
    question: 'Is there any danger ahead?',
    lang: 'en',
    session_id: sessionId,
    at: at(100),
  });
  check(
    r.entry.guard !== 'ok' || !containsBannedPhrase(r.entry.answer),
    `"any danger" question gives no safety claim (${r.entry.guard})`,
  );

  // Weak evidence → "I'm not sure" without calling the model.
  r = await q({
    question: 'What colour was the giraffe?',
    lang: 'en',
    session_id: sessionId,
    at: at(120),
  });
  check(
    r.entry.guard === 'abstained' &&
      r.entry.provider === 'none' &&
      r.entry.answer === TEMPLATES.notSure.en,
    `weak evidence (giraffe) → abstained, no AI call (${r.entry.guard}, ${r.entry.provider})`,
  );
  check(r.entry.latency_ms.vlm === 0, 'weak evidence: vlm stage took 0 ms');
  r = await q({
    question: 'Quelle était la couleur de la girafe ?',
    lang: 'fr',
    session_id: sessionId,
    at: at(120),
  });
  check(
    r.entry.guard === 'abstained' && r.entry.answer === TEMPLATES.notSure.fr,
    `FR weak evidence → "Je ne suis pas certain" (${r.entry.guard})`,
  );

  // Bad requests.
  for (const [name, body] of [
    ['empty question', { question: '  ', lang: 'en' }],
    ['German', { question: 'Was ist das?', lang: 'de' }],
    ['unknown field', { question: 'hi', lang: 'en', extra: 1 }],
    ['301 characters', { question: 'a'.repeat(301), lang: 'en' }],
  ]) {
    const bad = await ask(body);
    check(bad.status === 400, `${name} → 400 (${bad.status})`);
  }
  return asked;
}

// ---------------------------------------------------------------- qa

async function sectionQa(asked) {
  console.log('== qa log + feedback + socket ==');
  const list = qaListSchema.parse(await (await api('GET', '/api/qa?limit=100')).json());
  const logged = new Map(list.results.map((e) => [e.id, e]));
  check(
    asked.every((e) => logged.has(e.id)),
    `every answer is in GET /api/qa (${asked.filter((e) => logged.has(e.id)).length}/${asked.length})`,
  );
  const newestFirst = list.results.every(
    (e, i, all) => i === 0 || all[i - 1].asked_at >= e.asked_at,
  );
  check(newestFirst, 'history is newest first');
  const stagesOk = asked.every((e) =>
    ['parse', 'retrieve', 'vlm', 'guard', 'total'].every(
      (k) => typeof e.latency_ms[k] === 'number',
    ),
  );
  check(stagesOk, 'every answer has parse/retrieve/vlm/guard/total timings');
  const sample = asked[0];
  if (sample) {
    const reread = logged.get(sample.id);
    check(
      reread?.answer === sample.answer && reread?.guard === sample.guard,
      'the logged row matches the reply',
    );
    for (const value of [1, -1, null]) {
      const response = await api('POST', `/api/qa/${sample.id}/feedback`, { value });
      const entry = response.ok ? qaEntrySchema.parse(await response.json()) : null;
      check(entry?.feedback === value, `feedback ${value} saved`);
    }
  }
  check(
    (await api('POST', '/api/qa/999999999/feedback', { value: 1 })).status === 404,
    'feedback on an unknown id → 404',
  );
  check(
    (await api('POST', `/api/qa/${sample?.id ?? 1}/feedback`, { value: 2 })).status === 400,
    'feedback value 2 → 400',
  );
  check((await api('GET', '/api/qa?limit=0')).status === 400, 'GET /api/qa?limit=0 → 400');

  const events = openEvents();
  check(await events.opened, 'socket opened');
  const { entry } = await ask({ question: 'What colour was the giraffe?', lang: 'en' });
  const message = await waitMessage(
    events,
    (m) => m.type === 'qa_answered' && m.data.id === entry.id,
    5,
  );
  check(Boolean(message), `qa_answered arrives with the same id (${entry.id})`);
  check(events.invalid.length === 0, 'every socket message passed wsMessageSchema');
  events.socket.close();
}

// ---------------------------------------------------------------- audio

/** A short silent 16 kHz mono WAV (no recording tools needed). */
function silentWav(seconds = 1) {
  const samples = 16000 * seconds;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(16000, 24);
  buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples * 2, 40);
  return buffer;
}

function audioForm(type = 'audio/wav', bytes = silentWav()) {
  const form = new FormData();
  form.append('audio', new Blob([bytes], { type }), 'question.wav');
  form.append('lang', 'en');
  return form;
}

async function audioFilesInContainer() {
  const { stdout } = await run('docker', [
    'compose',
    'exec',
    '-T',
    'api',
    'sh',
    '-c',
    'find /tmp /data /app -xdev -type f \\( -name "*.wav" -o -name "*.m4a" -o -name "*.webm" \\) -newer /app/package.json 2>/dev/null | wc -l',
  ]);
  return Number(stdout.trim());
}

async function sectionAudio() {
  console.log('== audio fallback ==');
  const realKey = envValue('GEMINI_API_KEY');
  const response = await api('POST', '/api/ask', audioForm());
  if (!realKey) {
    check(response.status === 503, `no GEMINI_API_KEY → 503 (${response.status})`);
  } else {
    // A silent recording: Gemini should hear nothing (422) or, rarely, return something (200).
    check(
      [200, 422].includes(response.status),
      `real Gemini transcription of silence → 422 or 200 (${response.status})`,
    );
  }
  check(
    (await api('POST', '/api/ask', audioForm('image/png'))).status === 400,
    'a non-audio file → 400',
  );
  check(
    (await api('POST', '/api/ask', audioForm('audio/wav', Buffer.alloc(3 * 1024 * 1024))))
      .status === 413,
    'a 3 MB recording → 413',
  );
  check(
    (await audioFilesInContainer()) === 0,
    'no audio file was written inside the API container',
  );
}

// ---------------------------------------------------------------- fakes

/**
 * A fake AI server on this Mac. `script` is a list of replies used in order (the last one repeats):
 * a number = that HTTP error, a string = the model's text in the right envelope for the path.
 */
function startFake() {
  const fake = { requests: [], script: [] };
  fake.server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const json = body ? JSON.parse(body) : {};
      fake.requests.push({ path: req.url, headers: req.headers, body: json });
      const step = fake.script.length > 1 ? fake.script.shift() : fake.script[0];
      if (typeof step === 'number') {
        res.writeHead(step, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'fake error' } }));
        return;
      }
      if (typeof step === 'object') {
        // An error with a chosen body, e.g. Gemini's real quota error (D-064).
        res.writeHead(step.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(step.body));
        return;
      }
      // The model text may cite the first frame we were shown: "{FRAME}" is replaced by its id.
      const firstFrame = /Frame (\d+),/.exec(body)?.[1] ?? '0';
      const text = step.replaceAll('{FRAME}', firstFrame);
      let reply;
      if (req.url.startsWith('/v1/messages'))
        reply = { content: [{ type: 'text', text }], stop_reason: 'end_turn' };
      else if (req.url.includes(':generateContent'))
        reply = { candidates: [{ content: { parts: [{ text }] } }] };
      else reply = { choices: [{ message: { content: text } }] };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply));
    });
  });
  return new Promise((resolve) => fake.server.listen(FAKE_PORT, '0.0.0.0', () => resolve(fake)));
}

/** Recreate the API with extra environment (shell values win over .env in Compose). */
async function recreateApi(extraEnv) {
  await run('docker', ['compose', 'up', '-d', '--no-deps', '--wait', 'api'], {
    env: { ...process.env, ...extraEnv },
  });
}

const GOOD = '{"answer":"The text says: EXIT","confidence":0.9,"evidence_frame_ids":[{FRAME}]}';

/** The shape of Gemini's 429 when a quota is used up; `quotaId` says which one (D-064). */
const geminiQuota = (quotaId, retryDelay) => ({
  status: 429,
  body: {
    error: {
      code: 429,
      message: 'You exceeded your current quota. Please retry later.',
      status: 'RESOURCE_EXHAUSTED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [
            {
              quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
              quotaId,
            },
          ],
        },
        ...(retryDelay
          ? [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay }]
          : []),
      ],
    },
  },
});
// No retryDelay on purpose: then only the "daily → never retry" rule stops the retries.
const DAILY = geminiQuota('GenerateRequestsPerDayPerProjectPerModel-FreeTier', null);
const PER_MINUTE = geminiQuota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '33s');

async function sectionFakes(seeded) {
  console.log('== fake providers (backoff, formats, guardrails) ==');
  const { sessionId, at } = seeded;
  const question = {
    question: 'Did I see an exit sign?',
    lang: 'en',
    session_id: sessionId,
    at: at(120),
  };
  const fake = await startFake();
  try {
    // --- OpenAI-compatible ---
    await recreateApi({
      VLM_PROVIDER: 'openai',
      OPENAI_COMPAT_URL: `${FAKE_URL}/v1`,
      OPENAI_COMPAT_MODEL: 'fake-vision',
      OPENAI_COMPAT_KEY: 'k1',
      VLM_MAX_RPM: '600',
    });
    fake.requests = [];
    fake.script = [429, 429, GOOD];
    let r = await ask(question);
    check(
      r.entry.guard === 'ok' && r.entry.provider === 'openai',
      `openai: 429, 429, then an answer → ok (${r.entry.guard})`,
    );
    check(fake.requests.length === 3, `openai: exactly 3 requests (${fake.requests.length})`);
    check(
      r.entry.latency_ms.vlm >= 5500,
      `openai: waited about 2 s + 4 s (${r.entry.latency_ms.vlm} ms)`,
    );
    const sent = fake.requests[0];
    check(
      sent.path === '/v1/chat/completions' && sent.headers.authorization === 'Bearer k1',
      'openai: path and Bearer key',
    );
    const parts = sent.body.messages?.[1]?.content ?? [];
    check(
      sent.body.model === 'fake-vision' &&
        parts.some(
          (p) => p.type === 'image_url' && p.image_url.url.startsWith('data:image/jpeg;base64,'),
        ),
      'openai: model + JPEG data URL sent',
    );
    check(sent.body.response_format?.type === 'json_schema', 'openai: asks for the JSON schema');

    fake.requests = [];
    fake.script = [429];
    r = await ask(question);
    check(
      r.entry.guard === 'provider_busy' && r.entry.answer === TEMPLATES.busy.en,
      `openai: 429 forever → "busy" (${r.entry.guard})`,
    );
    check(fake.requests.length === 3, `openai: gave up after 3 requests (${fake.requests.length})`);

    fake.script = [400];
    fake.requests = [];
    r = await ask(question);
    check(
      r.entry.guard === 'provider_busy' && fake.requests.length === 1,
      `openai: 400 is not retried (${fake.requests.length} request)`,
    );

    fake.script = ['I think it says exit, but here is no JSON.'];
    r = await ask(question);
    check(
      r.entry.guard === 'no_evidence' && r.entry.answer === TEMPLATES.notSure.en,
      `openai: prose instead of JSON → "I'm not sure" (${r.entry.guard})`,
    );

    fake.script = [
      '```json\n{"answer":"You can cross safely.","confidence":0.95,"evidence_frame_ids":[{FRAME}]}\n```',
    ];
    r = await ask(question);
    check(
      r.entry.guard === 'banned_phrase' && !containsBannedPhrase(r.entry.answer),
      `openai: fenced JSON saying "cross safely" → banned_phrase (${r.entry.guard})`,
    );

    fake.script = [
      '{"answer":"The text says EXIT.","confidence":0.2,"evidence_frame_ids":[{FRAME}]}',
    ];
    r = await ask(question);
    check(
      r.entry.guard === 'low_confidence',
      `openai: confidence 0.2 → low_confidence (${r.entry.guard})`,
    );

    fake.script = [
      '{"answer":"The text says EXIT.","confidence":0.9,"evidence_frame_ids":[987654321]}',
    ];
    r = await ask(question);
    check(
      r.entry.guard === 'no_evidence',
      `openai: cites a frame it was not given → no_evidence (${r.entry.guard})`,
    );

    // --- Claude ---
    await recreateApi({
      VLM_PROVIDER: 'claude',
      ANTHROPIC_API_KEY: 'sk-fake',
      ANTHROPIC_BASE_URL: FAKE_URL,
      VLM_MAX_RPM: '600',
    });
    fake.requests = [];
    fake.script = [503, GOOD];
    r = await ask(question);
    check(
      r.entry.guard === 'ok' && r.entry.provider === 'claude',
      `claude: 503 then an answer → ok (${r.entry.guard})`,
    );
    const c = fake.requests[0];
    check(
      c?.path === '/v1/messages' &&
        c.headers['x-api-key'] === 'sk-fake' &&
        c.headers['anthropic-version'] === '2026-10-21',
      'claude: path, x-api-key, anthropic-version',
    );
    check(
      c?.body.model === 'claude-haiku-5-5' && c.body.output_config?.format?.type === 'json_schema',
      'claude: model + output_config.format json_schema',
    );
    check(
      c?.body.messages?.[0]?.content?.some(
        (p) => p.type === 'image' && p.source?.media_type === 'image/jpeg',
      ),
      'claude: base64 JPEG image blocks',
    );

    // --- Gemini (answers and the audio fallback) ---
    await recreateApi({
      VLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'g-fake',
      GEMINI_BASE_URL: FAKE_URL,
      VLM_MAX_RPM: '600',
    });
    fake.requests = [];
    fake.script = [GOOD];
    r = await ask(question);
    check(
      r.entry.guard === 'ok' && r.entry.provider === 'gemini',
      `gemini: answer → ok (${r.entry.guard})`,
    );
    const g = fake.requests[0];
    check(
      g?.path.includes('/v1beta/models/gemini-2.5-flash:generateContent?key=g-fake'),
      'gemini: model path + key',
    );
    check(
      g?.body.generationConfig?.responseMimeType === 'application/json' &&
        g.body.contents?.[0]?.parts?.some((p) => p.inline_data?.mime_type === 'image/jpeg'),
      'gemini: JSON response + inline JPEG',
    );

    fake.requests = [];
    fake.script = ['Did I see an exit sign?', GOOD];
    const form = audioForm();
    form.append('session_id', String(sessionId));
    form.append('at', at(120));
    const response = await api('POST', '/api/ask', form);
    const entry = response.ok ? qaEntrySchema.parse(await response.json()) : null;
    check(
      entry?.question === 'Did I see an exit sign?',
      `audio: transcribed question used ("${entry?.question}")`,
    );
    check(
      typeof entry?.latency_ms.transcribe === 'number' &&
        entry.latency_ms.total >= entry.latency_ms.transcribe,
      'audio: transcribe stage timed and counted in total',
    );
    check(
      fake.requests[0]?.body.contents?.[0]?.parts?.some(
        (p) => p.inline_data?.mime_type === 'audio/wav',
      ),
      'audio: recording sent to Gemini as inline audio/wav',
    );
    check((await audioFilesInContainer()) === 0, 'audio: nothing written to disk');

    // Daily quota used up (D-064): one request, no retry, its own sentence and reason.
    fake.requests = [];
    fake.script = [DAILY];
    r = await ask(question);
    check(
      r.entry.guard === 'daily_limit' &&
        r.entry.answer === TEMPLATES.dailyLimit.en &&
        fake.requests.length === 1,
      `gemini: daily quota used up → "try again tomorrow", no retry (${r.entry.guard}, ${fake.requests.length} request)`,
    );
    r = await ask({ ...question, question: 'Ai-je vu une sortie ?', lang: 'fr' });
    check(
      r.entry.answer === TEMPLATES.dailyLimit.fr,
      `gemini: daily quota in French ("${r.entry.answer}")`,
    );
    // Per-minute quota with retryDelay 33 s (in the body, no header): longer than 10 s → give up at once.
    fake.requests = [];
    fake.script = [PER_MINUTE];
    r = await ask(question);
    check(
      r.entry.guard === 'provider_busy' && fake.requests.length === 1,
      `gemini: per-minute 429 asking for 33 s → "busy" without waiting (${r.entry.guard}, ${fake.requests.length} request)`,
    );
    // Audio while the daily quota is used up → 503 that says so.
    fake.script = [DAILY];
    const dailyAudio = await api('POST', '/api/ask', audioForm());
    const dailyBody = await dailyAudio.json();
    check(
      dailyAudio.status === 503 && /tomorrow/.test(dailyBody.error),
      `audio: daily quota → 503 "${dailyBody.error}"`,
    );

    // Window (D-063). Regression for the bug the real Gemini test found: retries used to push the
    // next question out. At 5 per minute: 503, 503, answer (3 calls), then a second question at
    // once must still be answered (4th call), not refused by the local limit.
    await recreateApi({
      VLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'g-fake',
      GEMINI_BASE_URL: FAKE_URL,
      VLM_MAX_RPM: '5',
    });
    fake.requests = [];
    fake.script = [503, 503, GOOD];
    r = await ask(question);
    check(r.entry.guard === 'ok', `window: 503, 503, answer → ok (${r.entry.guard})`);
    r = await ask(question);
    check(
      r.entry.guard === 'ok' && fake.requests.length === 4,
      `window: the next question right after the retries is answered (${r.entry.guard}, ${fake.requests.length} calls)`,
    );
    // Full window: 5th call fits, the 6th would wait ~a minute → refused locally without a request.
    r = await ask(question);
    check(
      r.entry.guard === 'ok' && fake.requests.length === 5,
      `window: 5th call in the minute goes out (${fake.requests.length})`,
    );
    r = await ask(question);
    check(
      r.entry.guard === 'provider_busy' && fake.requests.length === 5,
      `window: 6th call in the minute → "busy", no request sent (${r.entry.guard}, ${fake.requests.length})`,
    );
  } finally {
    fake.server.close();
    await recreateApi({}); // back to the .env values
  }
}

// ---------------------------------------------------------------- browser

/** Set a React-controlled input's value the way typing would. */
const typeInto = (selector, text) => `(() => {
  const input = document.querySelector(${JSON.stringify(selector)});
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, ${JSON.stringify(text)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`;
const clickTab = (label) =>
  `[...document.querySelectorAll('.tabs button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`;

async function sectionBrowser(seeded) {
  console.log('== dashboard Assistant tab (headless browser) ==');
  const browserPath = findBrowser();
  if (!browserPath) {
    console.log('  SKIP  no Brave or Chrome installed');
    skippedBrowser = true;
    return;
  }
  const page = await openPage(browserPath, WEB);
  try {
    check(await page.waitFor(`document.querySelector('.tabs') !== null`, 15), 'dashboard loaded');
    await page.evaluate(clickTab('Assistant'));
    check(
      await page.waitFor(`document.querySelector('.ask-box input[type=text]') !== null`, 5),
      'Assistant tab shows the question box',
    );
    check(
      await page.waitFor(`document.querySelector('.qa-history') !== null`, 5),
      'Assistant tab shows the history',
    );

    // The Ask button stays disabled until the page's socket is connected (the API may have just
    // been recreated by the fakes section), so wait for it instead of clicking a disabled button.
    check(
      await page.waitFor(
        `document.querySelector('.ask-box button[type=submit]')?.disabled === false`,
        20,
      ),
      'the Ask button is enabled (socket connected)',
    );
    // Memory question with no session: its qa_log row survives deleting the session below.
    await page.evaluate(typeInto('.ask-box input[type=text]', 'Did I see an exit sign?'));
    await page.evaluate(`document.querySelector('.ask-box button[type=submit]').click()`);
    check(
      await page.waitFor(
        `/EXIT/.test(document.querySelector('.ask-result .qa-answer')?.textContent ?? '')`,
        15,
      ),
      'the answer appears under the box',
    );
    const id = await page.evaluate(
      `Number(document.querySelector('.ask-result .qa-row')?.dataset.qaId)`,
    );
    check(
      await page.waitFor(
        `document.querySelector('.ask-result img.evidence-thumb[data-frame-id="${seeded.ids['sharp_text_en.jpg']}"]') !== null`,
        5,
      ),
      'the evidence thumbnail is shown',
    );
    const row = `.qa-history .qa-row[data-qa-id="${id}"]`;
    const rowShown = await page.waitFor(`document.querySelector('${row}') !== null`, 10);
    check(rowShown, 'the question appears in the history (qa_answered)');
    if (!rowShown) return; // the steps below click inside that row

    await page.evaluate(
      `document.querySelector('${row} button[aria-label="Good answer"]').click()`,
    );
    check(
      await page.waitFor(
        `document.querySelector('${row} button[aria-label="Good answer"]')?.getAttribute('aria-pressed') === 'true'`,
        5,
      ),
      '👍 shows as pressed',
    );
    const saved = qaListSchema
      .parse(await (await api('GET', '/api/qa?limit=50')).json())
      .results.find((e) => e.id === id);
    check(saved?.feedback === 1, 'the 👍 is saved in qa_log');

    // French via the radio button, safety question: the guard label is shown.
    await page.evaluate(`document.querySelectorAll('.ask-box input[type=radio]')[1].click()`);
    await page.evaluate(
      typeInto('.ask-box input[type=text]', 'Quelle était la couleur de la girafe ?'),
    );
    await page.evaluate(`document.querySelector('.ask-box button[type=submit]').click()`);
    check(
      await page.waitFor(
        `(document.querySelector('.ask-result .qa-answer')?.textContent ?? '').startsWith('Je ne suis pas certain')`,
        15,
      ),
      'FR weak question shows "Je ne suis pas certain"',
    );
    check(
      await page.evaluate(`document.querySelector('.ask-result .qa-guard-replaced') !== null`),
      'the replaced answer is marked',
    );

    // Delete the frames: the history row must still render, with "Frame N expired".
    await api('DELETE', `/api/sessions/${seeded.sessionId}`);
    seeded.deleted = true;
    await page.evaluate('location.reload()');
    await page.waitFor(`document.querySelector('.tabs') !== null`, 15);
    await page.evaluate(clickTab('Assistant'));
    check(
      await page.waitFor(`document.querySelector('${row} .evidence-missing') !== null`, 10),
      'a deleted evidence frame shows "Frame expired"',
    );
    check(
      await page.evaluate(
        `document.querySelector('${row} .qa-answer')?.textContent.includes('EXIT')`,
      ),
      'the rest of the row still shows',
    );
    const errors = page.pageErrors.filter((e) => !/404|Failed to load resource/.test(e));
    check(errors.length === 0, `no page errors (${errors.join(' | ')})`);
  } finally {
    await page.close();
  }
}

// ---------------------------------------------------------------- main

const all = ['tables', 'ask', 'qa', 'audio', 'fakes', 'browser'];
const chosen = process.argv.slice(2).length ? process.argv.slice(2) : all;
let seeded = null;
let asked = [];
try {
  if (chosen.includes('tables')) await sectionTables();
  if (chosen.some((s) => s !== 'tables' && s !== 'audio')) seeded = await seed();
  if (chosen.includes('ask')) asked = await sectionAsk(seeded);
  if (chosen.includes('qa')) await sectionQa(asked);
  if (chosen.includes('audio')) await sectionAudio();
  if (chosen.includes('fakes')) await sectionFakes(seeded);
  if (chosen.includes('browser')) await sectionBrowser(seeded);
} catch (error) {
  check(false, `crashed: ${error.stack}`);
} finally {
  if (seeded && !seeded.deleted) await api('DELETE', `/api/sessions/${seeded.sessionId}`);
}
await sleep(0);
if (failed) process.exit(1);
process.exit(skippedBrowser ? 3 : 0);

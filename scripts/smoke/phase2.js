// Phase 2 smoke check, run on the host against the running API:
//   node scripts/smoke/phase2.js [section]      (sections: ingest, time, text, semantic, hybrid, retention)
// WARNING: `retention` ends with DELETE /api/data, which erases EVERY session and frame (D-034).
// Uploads the vision fixtures through the API and compares every answer with phase2-expected.json.
// Exit code 1 = at least one check failed. It cleans up the sessions it creates.
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import {
  ingestResultSchema,
  frameSchema,
  searchResultSchema,
  semanticSearchResultSchema,
  hybridSearchResultSchema,
  sessionSchema,
  retentionStatusSchema,
  retentionRunSchema,
  deleteAllResultSchema,
} from '@blindassist/shared';

const API = process.env.API_URL ?? 'http://localhost:3000';
const FIXTURES = new URL('../../services/vision/fixtures/', import.meta.url);
const expected = JSON.parse(
  await readFile(new URL('./phase2-expected.json', import.meta.url), 'utf8'),
);

// D-094 thresholds, mean grey difference 0-255 between upload and saved image (measured on bus.jpg).
const HEAD_MIN_CHANGE = 15; // bus.jpg: 37.7 (3 people)
const OUTSIDE_MAX_CHANGE = 2; // bus.jpg: 0.5 (JPEG re-encoding only)

let failed = false;
function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

async function api(method, path, body) {
  const options = { method };
  if (body instanceof FormData) options.body = body;
  else if (body) {
    options.body = JSON.stringify(body);
    options.headers = { 'content-type': 'application/json' };
  }
  return fetch(`${API}${path}`, options);
}

/** Width and height from a JPEG's "start of frame" header (no image library needed). */
function jpegSize(bytes) {
  let i = 2; // skip the FFD8 start marker
  while (i < bytes.length) {
    const marker = bytes[i + 1];
    const length = bytes.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3)
      return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    i += 2 + length;
  }
  return null;
}

/** Remove sessions left behind by an earlier, interrupted run (they would make uploads "already_stored"). */
async function deleteSmokeSessions() {
  const sessions = sessionSchema.array().parse(await (await api('GET', '/api/sessions')).json());
  for (const s of sessions.filter((s) => s.source === 'smoke'))
    await api('DELETE', `/api/sessions/${s.id}`);
}

async function upload(sessionId, file, capturedAt, type = 'image/jpeg') {
  const form = new FormData();
  form.append('image', new Blob([await readFile(new URL(file, FIXTURES))], { type }), file);
  form.append('session_id', String(sessionId));
  form.append('captured_at', capturedAt.toISOString());
  return api('POST', '/api/frames', form);
}

/** Mean of a list of numbers (0 for an empty list). */
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

/**
 * D-094 privacy check. Frame with people: the top of each person box (a square as tall as the box
 * is wide) must differ a lot from the upload, and the picture outside every person box must stay
 * almost the same (only JPEG re-encoding). Frame without people: saved byte for byte.
 * Written separately from apps/api/src/storage/blurHeads.js on purpose (a check must not share
 * code with what it checks, D-091).
 */
async function checkHeadsBlurred(name, file, frame, served) {
  const uploaded = await readFile(new URL(file, FIXTURES));
  const people = frame.objects.filter((o) => o.label === 'person');
  if (people.length === 0) {
    check(served.equals(uploaded), `${name} has no person → saved unchanged`);
    return;
  }
  const grey = (bytes) =>
    sharp(bytes).rotate().greyscale().raw().toBuffer({ resolveWithObject: true });
  const [before, after] = await Promise.all([grey(uploaded), grey(served)]);
  const { width, height } = before.info;
  if (after.info.width !== width || after.info.height !== height) {
    check(false, `${name} saved image has the upload's size`);
    return;
  }
  const boxes = people.map(({ bbox: [x1, y1, x2, y2] }) => ({
    x1: x1 * width,
    y1: y1 * height,
    x2: x2 * width,
    y2: y2 * height,
    headBottom: y1 * height + (x2 - x1) * width, // square: as tall as the box is wide
  }));
  const head = [];
  const outside = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inBoxes = boxes.filter((b) => x >= b.x1 && x < b.x2 && y >= b.y1 && y < b.y2);
      const difference = Math.abs(before.data[y * width + x] - after.data[y * width + x]);
      if (inBoxes.some((b) => y < b.headBottom)) head.push(difference);
      else if (inBoxes.length === 0) outside.push(difference);
    }
  }
  const headChange = mean(head);
  const outsideChange = mean(outside);
  check(
    headChange >= HEAD_MIN_CHANGE,
    `${name}: ${people.length} head area(s) blurred (mean grey change ${headChange.toFixed(1)} ≥ ${HEAD_MIN_CHANGE})`,
  );
  check(
    outsideChange <= OUTSIDE_MAX_CHANGE,
    `${name}: rest of the picture kept (mean grey change ${outsideChange.toFixed(1)} ≤ ${OUTSIDE_MAX_CHANGE})`,
  );
}

async function sectionIngest(baseTime) {
  console.log('== ingest ==');
  const created = [];
  const frameIds = []; // frame id per upload (null when dropped), to check "same_frame_as"

  for (const plan of expected.ingest.sessions) {
    const response = await api('POST', '/api/sessions', { label: plan.label, source: 'smoke' });
    const session = sessionSchema.parse(await response.json());
    created.push(session.id);

    for (const [index, step] of plan.uploads.entries()) {
      const name = `${plan.label} #${index} ${step.file}`;
      const reply = await upload(session.id, step.file, new Date(baseTime + step.offset_s * 1000));
      const result = ingestResultSchema.parse(await reply.json());
      frameIds.push(result.frame_id ?? null);

      let ok = result.status === step.expect;
      if (step.drop_reason) ok &&= result.drop_reason === step.drop_reason;
      if (step.same_frame_as !== undefined) ok &&= result.frame_id === frameIds[step.same_frame_as];
      check(
        ok,
        `${name} → ${result.status}${result.drop_reason ? `/${result.drop_reason}` : ''} (expected ${step.expect}${step.drop_reason ? `/${step.drop_reason}` : ''})`,
      );
      if (result.status !== 'stored') continue;

      // The stored row must hold what vision found, and both files must be served.
      const frame = frameSchema.parse(
        await (await api('GET', `/api/frames/${result.frame_id}`)).json(),
      );
      for (const word of step.ocr_contains ?? [])
        check(
          frame.ocr_text.includes(word),
          `${name} OCR text contains "${word}" ("${frame.ocr_text}")`,
        );
      const labels = frame.objects.map((o) => o.label);
      for (const label of step.objects_include ?? [])
        check(labels.includes(label), `${name} objects include "${label}"`);
      if (step.enhanced !== undefined)
        check(
          frame.enhanced === step.enhanced,
          `${name} enhanced = ${frame.enhanced} (${frame.enhancement_applied.join(', ')})`,
        );

      const thumb = await api('GET', frame.thumb_url);
      const size = jpegSize(Buffer.from(await thumb.arrayBuffer()));
      check(
        thumb.headers.get('content-type') === 'image/jpeg' && size?.width === 320,
        `${name} thumbnail is a 320-px JPEG (${size?.width}x${size?.height})`,
      );
      const image = await api('GET', frame.image_url);
      check(image.ok, `${name} original image served (HTTP ${image.status})`);
      await checkHeadsBlurred(name, step.file, frame, Buffer.from(await image.arrayBuffer()));
    }
  }

  const sessions = await Promise.all(
    created.map(async (id) =>
      sessionSchema.parse(await (await api('GET', `/api/sessions/${id}`)).json()),
    ),
  );
  const storedPerSession = expected.ingest.sessions.map(
    (p) => p.uploads.filter((u) => u.expect === 'stored').length,
  );
  sessions.forEach((s, i) =>
    check(
      s.frame_count === storedPerSession[i],
      `${s.label} holds ${s.frame_count} frames (expected ${storedPerSession[i]})`,
    ),
  );

  // Boundary checks: bad input is refused with the right status, nothing is stored.
  const noImage = new FormData();
  noImage.append('session_id', String(created[0]));
  check(
    (await api('POST', '/api/frames', noImage)).status === 400,
    'upload without an image → 400',
  );
  check(
    (await upload(999_999_999, 'flower.jpg', new Date())).status === 404,
    'upload to an unknown session → 404',
  );
  const notImage = new FormData();
  notImage.append('image', new Blob(['hello'], { type: 'text/plain' }), 'x.txt');
  notImage.append('session_id', String(created[0]));
  check((await api('POST', '/api/frames', notImage)).status === 400, 'upload of a text file → 400');
  const badDate = new FormData();
  badDate.append(
    'image',
    new Blob([await readFile(new URL('flower.jpg', FIXTURES))], { type: 'image/jpeg' }),
    'f.jpg',
  );
  badDate.append('session_id', String(created[0]));
  badDate.append('captured_at', 'yesterday');
  check(
    (await api('POST', '/api/frames', badDate)).status === 400,
    'captured_at that is not ISO-8601 → 400 (Zod)',
  );

  // Cleanup: deleting the sessions removes rows and files.
  const firstFrame = frameIds.find((id) => id !== null);
  for (const id of created)
    check(
      (await api('DELETE', `/api/sessions/${id}`)).status === 204,
      `delete session ${id} → 204`,
    );
  check(
    (await api('GET', `/api/frames/${firstFrame}/image`)).status === 404,
    'deleted frame image → 404',
  );
}

/**
 * Create the plan's sessions and upload its files (each must be stored). Search sections use this
 * to build a known set of frames. Returns the session ids and two lookups:
 * label → session id, and file name → frame id.
 */
async function seed(plan, baseTime) {
  const sessionIds = {};
  const frameIds = {};
  for (const s of plan.sessions) {
    const response = await api('POST', '/api/sessions', { label: s.label, source: 'smoke' });
    sessionIds[s.label] = sessionSchema.parse(await response.json()).id;
    for (const u of s.uploads) {
      const reply = await upload(
        sessionIds[s.label],
        u.file,
        new Date(baseTime + u.offset_s * 1000),
      );
      const result = ingestResultSchema.parse(await reply.json());
      check(result.status === 'stored', `seed ${s.label} ${u.file} → ${result.status}`);
      frameIds[u.file] = result.frame_id ?? null;
    }
  }
  return { sessionIds, frameIds };
}

/** Delete the seeded sessions (rows + files), so the next section can upload the same bytes again. */
async function unseed(sessionIds) {
  for (const id of Object.values(sessionIds)) await api('DELETE', `/api/sessions/${id}`);
}

async function sectionTime(baseTime) {
  console.log('== time ==');
  const plan = expected.time;
  const { sessionIds, frameIds } = await seed(plan, baseTime);
  const ours = new Set(Object.values(frameIds));
  const fileOf = Object.fromEntries(Object.entries(frameIds).map(([file, id]) => [id, file]));
  const at = (offset) => new Date(baseTime + offset * 1000).toISOString();

  try {
    for (const q of plan.queries) {
      const params = new URLSearchParams();
      if (q.from_s !== null) params.set('from', at(q.from_s));
      if (q.to_s !== null) params.set('to', at(q.to_s));
      if (q.session) params.set('session_id', String(sessionIds[q.session]));
      if (q.limit) params.set('limit', String(q.limit));
      const reply = await api('GET', `/api/search/time?${params}`);
      const { results } = searchResultSchema.parse(await reply.json());
      // Frames from other (real) sessions may sit in the same window: compare only ours.
      const got = results.filter((f) => ours.has(f.id)).map((f) => fileOf[f.id]);
      check(
        JSON.stringify(got) === JSON.stringify(q.expect),
        `${q.name}: [${got.join(', ')}] (expected [${q.expect.join(', ')}])`,
      );
    }

    // Boundary checks: Zod refuses bad queries (400), unknown session → 404.
    const bad = [
      [`from=${at(60)}&to=${at(30)}`, 400, '"from" after "to"'],
      ['from=yesterday', 400, 'from that is not ISO-8601'],
      ['limit=0', 400, 'limit=0'],
      ['limit=1000', 400, 'limit=1000'],
      ['session_id=999999999', 404, 'unknown session'],
    ];
    for (const [query, status, name] of bad) {
      const reply = await api('GET', `/api/search/time?${query}`);
      check(reply.status === status, `${name} → ${reply.status} (expected ${status})`);
    }
  } finally {
    await unseed(sessionIds);
  }
}

async function sectionText(baseTime) {
  console.log('== text ==');
  const plan = expected.text;
  const { sessionIds, frameIds } = await seed(plan, baseTime);
  const ours = new Set(Object.values(frameIds));
  const fileOf = Object.fromEntries(Object.entries(frameIds).map(([file, id]) => [id, file]));

  try {
    for (const q of plan.queries) {
      const params = new URLSearchParams({ q: q.q });
      if (q.session) params.set('session_id', String(sessionIds[q.session]));
      const reply = await api('GET', `/api/search/text?${params}`);
      const { results } = searchResultSchema.parse(await reply.json());
      // Frames from other (real) sessions may contain the same words: compare only ours.
      const got = results.filter((f) => ours.has(f.id)).map((f) => fileOf[f.id]);
      check(
        JSON.stringify(got) === JSON.stringify(q.expect),
        `${q.name} ("${q.q}"): [${got.join(', ')}] (expected [${q.expect.join(', ')}])`,
      );
    }

    // Boundary checks: Zod refuses bad queries (400), unknown session → 404,
    // and text with no searchable word is a normal empty answer, not an error.
    const bad = [
      ['', 400, 'q missing'],
      ['q=%20%20%20', 400, 'q only spaces'],
      [`q=${'a'.repeat(201)}`, 400, 'q of 201 characters'],
      ['q=exit&limit=0', 400, 'limit=0'],
      ['q=exit&session_id=999999999', 404, 'unknown session'],
    ];
    for (const [query, status, name] of bad) {
      const reply = await api('GET', `/api/search/text?${query}`);
      check(reply.status === status, `${name} → ${reply.status} (expected ${status})`);
    }
    const reply = await api('GET', '/api/search/text?q=!!!');
    const body = reply.status === 200 ? searchResultSchema.parse(await reply.json()) : null;
    check(
      body?.results.length === 0,
      `q with no searchable word → ${reply.status} with ${body?.results.length ?? '?'} results (expected 200, 0)`,
    );
  } finally {
    await unseed(sessionIds);
  }
}

async function sectionSemantic(baseTime) {
  console.log('== semantic ==');
  const plan = expected.semantic;
  const { sessionIds, frameIds } = await seed(plan, baseTime);
  const ours = new Set(Object.values(frameIds));
  const fileOf = Object.fromEntries(Object.entries(frameIds).map(([file, id]) => [id, file]));

  try {
    for (const q of plan.queries) {
      const params = new URLSearchParams({ q: q.q });
      if (q.session) params.set('session_id', String(sessionIds[q.session]));
      const reply = await api('GET', `/api/search/semantic?${params}`);
      const { results } = semanticSearchResultSchema.parse(await reply.json());
      // Frames from other (real) sessions may look alike: compare only ours.
      const mine = results.filter((f) => ours.has(f.id));
      const got = mine.map((f) => fileOf[f.id]);
      const scores = mine.map((f) => f.similarity.toFixed(3)).join(', ');
      check(
        JSON.stringify(got) === JSON.stringify(q.expect),
        `${q.name} ("${q.q}"): [${got.join(', ')}] (expected [${q.expect.join(', ')}]) scores [${scores}]`,
      );
    }

    // min_similarity=-1 switches the cutoff off: every seeded frame comes back, most similar first.
    const params = new URLSearchParams({ q: 'une fleur', min_similarity: '-1' });
    const reply = await api('GET', `/api/search/semantic?${params}`);
    const { results } = semanticSearchResultSchema.parse(await reply.json());
    const mine = results.filter((f) => ours.has(f.id));
    const sorted = results.every((f, i) => i === 0 || results[i - 1].similarity >= f.similarity);
    check(
      mine.length === ours.size && fileOf[mine[0]?.id] === 'flower.jpg' && sorted,
      `no cutoff: ${mine.length}/${ours.size} seeded frames, first ${fileOf[mine[0]?.id]}, sorted ${sorted}`,
    );

    // Boundary checks: Zod refuses bad queries (400), unknown session → 404.
    const bad = [
      ['', 400, 'q missing'],
      ['q=%20%20%20', 400, 'q only spaces'],
      [`q=${'a'.repeat(201)}`, 400, 'q of 201 characters'],
      ['q=bus&limit=0', 400, 'limit=0'],
      ['q=bus&min_similarity=2', 400, 'min_similarity=2'],
      ['q=bus&session_id=999999999', 404, 'unknown session'],
    ];
    for (const [query, status, name] of bad) {
      const r = await api('GET', `/api/search/semantic?${query}`);
      check(r.status === status, `${name} → ${r.status} (expected ${status})`);
    }
  } finally {
    await unseed(sessionIds);
  }
}

async function sectionHybrid(baseTime) {
  console.log('== hybrid ==');
  const plan = expected.hybrid;
  const { sessionIds, frameIds } = await seed(plan, baseTime);
  const ours = new Set(Object.values(frameIds));
  const fileOf = Object.fromEntries(Object.entries(frameIds).map(([file, id]) => [id, file]));
  const at = (offset) => new Date(baseTime + offset * 1000).toISOString();

  try {
    for (const q of plan.queries) {
      const params = new URLSearchParams({ q: q.q });
      if (q.session) params.set('session_id', String(sessionIds[q.session]));
      if (q.from_s !== undefined) params.set('from', at(q.from_s));
      if (q.to_s !== undefined) params.set('to', at(q.to_s));
      const reply = await api('GET', `/api/search/hybrid?${params}`);
      const { results } = hybridSearchResultSchema.parse(await reply.json());
      // Frames from other (real) sessions may match too: compare only ours.
      const mine = results.filter((f) => ours.has(f.id));
      const got = mine.map((f) => fileOf[f.id]);
      const detail = mine
        .map((f) => `${f.score.toFixed(4)} ${[...f.matched_by].sort().join('+')}`)
        .join(', ');
      let ok = JSON.stringify(got) === JSON.stringify(q.expect);
      if (q.first_matched_by) {
        ok &&=
          JSON.stringify([...(mine[0]?.matched_by ?? [])].sort()) ===
          JSON.stringify(q.first_matched_by);
      }
      check(
        ok,
        `${q.name} ("${q.q}"): [${got.join(', ')}] (expected [${q.expect.join(', ')}]) [${detail}]`,
      );
    }

    // Fusion sanity on a query that hits both lists: sorted by score, each score within RRF bounds,
    // and a frame found by the picture list reports its similarity (null otherwise).
    const reply = await api('GET', '/api/search/hybrid?q=an%20exit%20sign&min_similarity=-1');
    const { results } = hybridSearchResultSchema.parse(await reply.json());
    const sorted = results.every((f, i) => i === 0 || results[i - 1].score >= f.score);
    const similarityOk = results.every(
      (f) => f.matched_by.includes('semantic') === (f.similarity !== null),
    );
    check(
      results.length >= ours.size && sorted && similarityOk,
      `no cutoff: ${results.length} results (≥ ${ours.size}), sorted ${sorted}, similarity matches matched_by ${similarityOk}`,
    );

    // Boundary checks: Zod refuses bad queries (400), unknown session → 404.
    const bad = [
      ['', 400, 'q missing'],
      ['q=%20%20%20', 400, 'q only spaces'],
      [`q=${'a'.repeat(201)}`, 400, 'q of 201 characters'],
      ['q=bus&limit=0', 400, 'limit=0'],
      ['q=bus&min_similarity=2', 400, 'min_similarity=2'],
      [`q=bus&from=${at(60)}&to=${at(30)}`, 400, '"from" after "to"'],
      ['q=bus&session_id=999999999', 404, 'unknown session'],
    ];
    for (const [query, status, name] of bad) {
      const r = await api('GET', `/api/search/hybrid?${query}`);
      check(r.status === status, `${name} → ${r.status} (expected ${status})`);
    }
  } finally {
    await unseed(sessionIds);
  }
}

async function sectionRetention() {
  console.log('== retention ==');
  const plan = expected.retention;
  const minute = 60 * 1000;

  // 1. The timer is alive: it ran at startup and then every interval_seconds.
  const status = retentionStatusSchema.parse(await (await api('GET', '/api/retention')).json());
  const lastRunAge = status.last_run ? Date.now() - Date.parse(status.last_run.at) : Infinity;
  check(
    lastRunAge <= (status.interval_seconds + 30) * 1000,
    `timer ran ${Math.round(lastRunAge / 1000)} s ago (interval ${status.interval_seconds} s, retention ${status.retention_minutes} min)`,
  );

  // 2. Seed old and new frames (captured_at decides their age, D-024).
  const capturedAt = {
    old: new Date(Date.now() - (status.retention_minutes + 30) * minute),
    new: new Date(Date.now() - minute),
  };
  const response = await api('POST', '/api/sessions', { label: plan.label, source: 'smoke' });
  const sessionId = sessionSchema.parse(await response.json()).id;
  const ids = { old: [], new: [] };
  for (const u of plan.uploads) {
    const reply = await upload(sessionId, u.file, capturedAt[u.age]);
    const result = ingestResultSchema.parse(await reply.json());
    check(result.status === 'stored', `seed ${u.age} ${u.file} → ${result.status}`);
    if (result.frame_id) ids[u.age].push(result.frame_id);
  }

  // 3. Run retention now. The timer may have deleted some old frames between upload and this call,
  //    so `deleted` can be smaller; the 404 checks below are the real proof.
  const run = retentionRunSchema.parse(await (await api('POST', '/api/retention/run')).json());
  const cutoffOk =
    Math.abs(Date.parse(run.cutoff) - (Date.now() - status.retention_minutes * minute)) < minute;
  check(
    run.deleted <= ids.old.length && cutoffOk,
    `run: deleted ${run.deleted}, cutoff ${run.cutoff}`,
  );

  // 4. Old frames: row and both files gone. New frames: row and both files still there.
  for (const id of ids.old)
    for (const path of ['', '/image', '/thumb']) {
      const r = await api('GET', `/api/frames/${id}${path}`);
      check(r.status === 404, `old frame ${id}${path} → ${r.status} (expected 404)`);
    }
  for (const id of ids.new)
    for (const path of ['', '/image', '/thumb']) {
      const r = await api('GET', `/api/frames/${id}${path}`);
      check(r.status === 200, `new frame ${id}${path} → ${r.status} (expected 200)`);
    }
  const session = sessionSchema.parse(
    await (await api('GET', `/api/sessions/${sessionId}`)).json(),
  );
  check(
    session.frame_count === ids.new.length,
    `session keeps ${session.frame_count} frame(s) (expected ${ids.new.length})`,
  );

  // 5. Delete all now: every session and frame disappears.
  const all = deleteAllResultSchema.parse(await (await api('DELETE', '/api/data')).json());
  check(
    all.sessions >= 1 && all.frames >= ids.new.length,
    `delete all: ${all.sessions} session(s), ${all.frames} frame(s)`,
  );
  const left = sessionSchema.array().parse(await (await api('GET', '/api/sessions')).json());
  check(left.length === 0, `sessions after delete all: ${left.length} (expected 0)`);
  for (const id of ids.new) {
    const r = await api('GET', `/api/frames/${id}/image`);
    check(r.status === 404, `frame ${id} image after delete all → ${r.status} (expected 404)`);
  }
  const twice = deleteAllResultSchema.parse(await (await api('DELETE', '/api/data')).json());
  check(twice.sessions === 0 && twice.frames === 0, 'delete all on an empty database → 0 / 0');
}

const SECTIONS = {
  ingest: sectionIngest,
  time: sectionTime,
  text: sectionText,
  semantic: sectionSemantic,
  hybrid: sectionHybrid,
  retention: sectionRetention,
};
const wanted = process.argv[2] ? [process.argv[2]] : Object.keys(SECTIONS);
if (!wanted.every((name) => name in SECTIONS)) {
  console.error(`unknown section; choose from: ${Object.keys(SECTIONS).join(', ')}`);
  process.exit(2);
}

try {
  await deleteSmokeSessions();
  // A base time a few minutes in the past keeps every frame younger than the retention window.
  const baseTime = Date.now() - 10 * 60 * 1000;
  for (const name of wanted) await SECTIONS[name](baseTime);
} catch (error) {
  check(false, `unexpected error: ${error.message}`);
  await deleteSmokeSessions().catch(() => {});
}
console.log(failed ? 'phase 2 smoke FAILED' : 'phase 2 smoke passed');
process.exitCode = failed ? 1 : 0;

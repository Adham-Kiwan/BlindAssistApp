// The Search tab's checks (P5-T05, D-058), called from phase5.js with its helpers.
// Every search is limited to this run's own sessions, so frames already in the database cannot
// change the answers.
import { API, sleep } from './streamHelpers.js';

const TEN_MINUTES = 10 * 60 * 1000;
const SEARCH = `document.querySelector('section[aria-label="Search"]')`;
const ALERT = `(${SEARCH}.querySelector('[role="alert"]')?.innerText ?? '')`;
const EMPTY = `(${SEARCH}.querySelector('.search-empty')?.innerText ?? '')`;

/** The ids of the rows on the page, top first. */
export const rowIds = (page) =>
  page.evaluate(
    `[...${SEARCH}.querySelectorAll('[data-frame-id]')].map((row) => Number(row.dataset.frameId))`,
  );

export const clickTab = (page, title) =>
  page.evaluate(
    `[...document.querySelectorAll('nav button')].find((b) => b.innerText === ${JSON.stringify(title)}).click()`,
  );

/**
 * Change one form field the way typing does. React remembers the last value it saw on an input,
 * so the value has to be written with the browser's own setter for React to notice the change.
 */
export const setFieldIn = (page, section, name, value) =>
  page.evaluate(`(() => {
    const field = ${section}.querySelector('[name=${JSON.stringify(name)}]');
    const prototype = field instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(prototype.prototype, 'value').set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  })()`);

const setField = (page, name, value) => setFieldIn(page, SEARCH, name, value);

const setMode = (page, mode) =>
  page.evaluate(`${SEARCH}.querySelector('input[name="mode"][value="${mode}"]').click()`);

/** Press Search without waiting for the reply. */
const pressSearch = (page) =>
  page.evaluate(`(${SEARCH}.querySelector('.search-submit').click(),
    new Promise((resolve) => setTimeout(resolve, 0)))`);

/** Press Search and wait until the page stops saying "Searching…". */
async function search(page) {
  await pressSearch(page);
  return page.waitFor(`!${SEARCH}.querySelector('.search-loading')`, 20);
}

/** Fill the form and search. Fields left out are cleared, so one search cannot affect the next. */
export async function searchFor(page, { mode, q = '', session = '', from = '', to = '' }) {
  await setMode(page, mode);
  if (mode !== 'time') {
    await page.waitFor(`!!${SEARCH}.querySelector('[name="q"]')`, 3);
    await setField(page, 'q', q);
  }
  await setField(page, 'sessionId', String(session));
  await setField(page, 'from', from);
  await setField(page, 'to', to);
  return search(page);
}

/** A moment as the browser's date field writes it: the browser's local time, with no zone. */
function localValue(page, date) {
  return page.evaluate(`(() => {
    const date = new Date(${date.getTime()});
    const two = (n) => String(n).padStart(2, '0');
    return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate()) + 'T' +
      two(date.getHours()) + ':' + two(date.getMinutes()) + ':' + two(date.getSeconds());
  })()`);
}

async function apiSearch(kind, query) {
  const response = await fetch(`${API}/api/search/${kind}?${new URLSearchParams(query)}`);
  return { status: response.status, body: await response.json() };
}

/** The new from/to of text and semantic search, without a browser. */
async function checkApiWindows(check, ids, session) {
  const now = Date.now();
  const inside = {
    from: new Date(now - TEN_MINUTES / 2).toISOString(),
    to: new Date(now + TEN_MINUTES / 2).toISOString(),
  };
  const before = {
    from: new Date(now - 3 * TEN_MINUTES).toISOString(),
    to: new Date(now - 2 * TEN_MINUTES).toISOString(),
  };
  const backwards = { from: inside.to, to: inside.from };

  for (const [kind, q, id] of [
    ['text', 'EXIT', ids.sharp_text_en],
    ['semantic', 'a flower', ids.flower],
  ]) {
    const shared = { q, session_id: session };
    const found = await apiSearch(kind, { ...shared, ...inside });
    check(found.body.results?.[0]?.id === id, `${kind}: a frame inside from/to is found`);
    const missed = await apiSearch(kind, { ...shared, ...before });
    check(missed.body.results?.length === 0, `${kind}: a frame outside from/to is left out`);
    const refused = await apiSearch(kind, { ...shared, ...backwards });
    check(refused.status === 400, `${kind}: from after to is refused (${refused.status})`);
  }
}

async function checkTimeMode(page, check, ids, sessions) {
  await searchFor(page, { mode: 'time', session: sessions.a });
  const shown = await rowIds(page);
  const api = await apiSearch('time', { session_id: sessions.a, limit: 50 });
  check(
    JSON.stringify(shown) === JSON.stringify(api.body.results.map((frame) => frame.id)),
    `time: rows and order equal the API reply (${shown.join(', ')})`,
  );
  check(shown.indexOf(ids.bus) === shown.length - 1, 'time: the oldest frame is last');

  // Typed as local time: a page that sent these values as UTC would look in the wrong place.
  const from = await localValue(page, new Date(Date.now() - TEN_MINUTES / 2));
  const to = await localValue(page, new Date(Date.now() + TEN_MINUTES / 2));
  await searchFor(page, { mode: 'time', session: sessions.a, from, to });
  const windowed = await rowIds(page);
  check(
    windowed.includes(ids.flower) && !windowed.includes(ids.bus),
    `time: a window typed in local time keeps the recent frames only (${windowed.join(', ')})`,
  );

  await searchFor(page, { mode: 'time', session: sessions.b });
  const other = await rowIds(page);
  check(
    other.includes(ids.china) && !other.includes(ids.flower),
    `session filter: only that session's frames are listed (${other.join(', ')})`,
  );
}

async function checkTextMode(page, check, ids, sessions) {
  await searchFor(page, { mode: 'text', q: 'EXIT', session: sessions.a });
  const exit = await rowIds(page);
  check(
    exit[0] === ids.sharp_text_en && !exit.includes(ids.flower),
    `text: EXIT finds the English sign and not the flower (${exit.join(', ')})`,
  );
  check(
    await page.waitFor(`${SEARCH}.querySelector('[data-frame-id] img').naturalWidth > 0`, 5),
    'text: the thumbnail really loaded',
  );
  check(
    !(await page.evaluate(`!!${SEARCH}.querySelector('.frame-similarity')`)),
    'text: a row shows no similarity',
  );

  await searchFor(page, { mode: 'text', q: 'SORTIE', session: sessions.b });
  check((await rowIds(page))[0] === ids.sharp_text_fr, 'text: SORTIE finds the French sign');

  await searchFor(page, { mode: 'text', q: 'EXIT', session: sessions.b });
  check((await rowIds(page)).length === 0, 'session filter applies to text search');

  const past = await localValue(page, new Date(Date.now() - 3 * TEN_MINUTES));
  const pastEnd = await localValue(page, new Date(Date.now() - 2 * TEN_MINUTES));
  await searchFor(page, { mode: 'text', q: 'EXIT', session: sessions.a, from: past, to: pastEnd });
  check((await rowIds(page)).length === 0, 'time filter applies to text search');

  await searchFor(page, { mode: 'text', q: 'zzzqqqxxx', session: sessions.a });
  check(
    (await page.evaluate(EMPTY)).includes('No frame has all of these words'),
    'text: no match says so',
  );
}

async function checkSemanticMode(page, check, ids, sessions) {
  for (const q of ['a flower', 'une fleur']) {
    await searchFor(page, { mode: 'semantic', q, session: sessions.a });
    check((await rowIds(page))[0] === ids.flower, `semantic: "${q}" puts the flower first`);
  }

  const api = await apiSearch('semantic', { q: 'une fleur', session_id: sessions.a, limit: 50 });
  const shown = await page.evaluate(
    `${SEARCH}.querySelector('[data-frame-id] .frame-similarity')?.innerText ?? ''`,
  );
  const expected = `Similarity ${api.body.results[0].similarity.toFixed(2)}`;
  check(shown.includes(expected), `semantic: the row shows ${expected} (${shown.trim()})`);

  await searchFor(page, { mode: 'semantic', q: 'a flower', session: sessions.b });
  check(!(await rowIds(page)).includes(ids.flower), 'session filter applies to semantic search');

  const past = await localValue(page, new Date(Date.now() - 3 * TEN_MINUTES));
  const pastEnd = await localValue(page, new Date(Date.now() - 2 * TEN_MINUTES));
  await searchFor(page, {
    mode: 'semantic',
    q: 'a flower',
    session: sessions.a,
    from: past,
    to: pastEnd,
  });
  check((await rowIds(page)).length === 0, 'time filter applies to semantic search');

  await searchFor(page, { mode: 'semantic', q: 'an elephant', session: sessions.a });
  check(
    (await page.evaluate(EMPTY)).includes('No frame looks close enough'),
    'semantic: an unrelated description says nothing is close enough',
  );
}

/** Blank words and backwards times are stopped in the page: no request leaves it. */
async function checkStoppedInPage(page, check, sessions) {
  await page.evaluate(`(() => {
    window.__realFetch = window.fetch;
    window.__searchCalls = 0;
    window.fetch = (url, options) => {
      if (String(url).includes('/api/search/')) window.__searchCalls += 1;
      return window.__realFetch(url, options);
    };
  })()`);
  try {
    await searchFor(page, { mode: 'text', q: '   ', session: sessions.a });
    check((await page.evaluate(ALERT)).includes('Type something'), 'blank words show a message');

    const later = await localValue(page, new Date(Date.now() + TEN_MINUTES));
    const earlier = await localValue(page, new Date(Date.now() - TEN_MINUTES));
    await searchFor(page, { mode: 'time', session: sessions.a, from: later, to: earlier });
    check(
      (await page.evaluate(ALERT)).includes('must not be after'),
      'from after to shows a plain message',
    );
    check((await page.evaluate('window.__searchCalls')) === 0, 'neither mistake sent a request');
  } finally {
    await page.evaluate('window.fetch = window.__realFetch');
  }
}

async function checkFailureAndOrder(page, check, ids, sessions) {
  await page.evaluate(`(() => {
    window.__realFetch = window.fetch;
    window.fetch = (url, options) => String(url).includes('/api/search/')
      ? Promise.resolve(new Response('{"error":"internal error"}', { status: 500 }))
      : window.__realFetch(url, options);
  })()`);
  await searchFor(page, { mode: 'time', session: sessions.a });
  await page.evaluate('window.fetch = window.__realFetch');
  check(
    (await page.evaluate(ALERT)).includes('internal error') && (await rowIds(page)).length === 0,
    'a failed search shows the error and no rows',
  );

  // Only the first search is delayed, so it answers after the second one.
  await page.evaluate(`(() => {
    window.fetch = (url, options) => String(url).includes('q=a+flower')
      ? new Promise((resolve) => setTimeout(resolve, 3000)).then(() => window.__realFetch(url, options))
      : window.__realFetch(url, options);
  })()`);
  try {
    await setMode(page, 'semantic');
    await page.waitFor(`!!${SEARCH}.querySelector('[name="q"]')`, 3);
    await setField(page, 'sessionId', String(sessions.a));
    await setField(page, 'from', '');
    await setField(page, 'to', '');
    await setField(page, 'q', 'a flower');
    await pressSearch(page);
    await setField(page, 'q', 'a bus');
    await search(page);
    check((await rowIds(page))[0] === ids.bus, 'the newer search shows its result');
    await sleep(3500);
    check(
      (await rowIds(page))[0] === ids.bus,
      'a slow older reply does not replace the newer result',
    );
  } finally {
    await page.evaluate('window.fetch = window.__realFetch');
  }
}

async function checkKeptAcrossTabs(page, check, ids, sessions) {
  await searchFor(page, { mode: 'text', q: 'EXIT', session: sessions.a });
  const before = await rowIds(page);
  await clickTab(page, 'Timeline');
  await page.waitFor(`!${SEARCH}`, 3);
  await clickTab(page, 'Search');
  await page.waitFor(`!!${SEARCH}`, 3);
  check(
    (await page.evaluate(`${SEARCH}.querySelector('[name="q"]').value`)) === 'EXIT' &&
      JSON.stringify(await rowIds(page)) === JSON.stringify(before),
    'words and rows are still there after a tab change',
  );
  await setMode(page, 'semantic');
  check(
    await page.waitFor(`${SEARCH}.querySelectorAll('[data-frame-id]').length === 0`, 3),
    'changing the mode clears the rows',
  );
}

/**
 * @param {Awaited<ReturnType<typeof import('./browser.js').openPage>>} page
 * @param {{ check: Function, createSmokeSession: Function, deleteSession: Function, uploadFixture: Function }} helpers
 */
export async function checkSearch(
  page,
  { check, createSmokeSession, deleteSession, uploadFixture },
) {
  const sessions = {
    a: await createSmokeSession('phase5 search A'),
    b: await createSmokeSession('phase5 search B'),
  };
  try {
    const ids = {};
    for (const name of ['sharp_text_en', 'flower']) {
      ids[name] = await uploadFixture(sessions.a, name);
      if (ids[name] === null) return;
    }
    ids.bus = await uploadFixture(sessions.a, 'bus', new Date(Date.now() - TEN_MINUTES));
    if (ids.bus === null) return;
    for (const name of ['sharp_text_fr', 'china']) {
      ids[name] = await uploadFixture(sessions.b, name);
      if (ids[name] === null) return;
    }

    await checkApiWindows(check, ids, sessions.a);

    await clickTab(page, 'Search');
    const listed = await page.waitFor(
      `!!${SEARCH}?.querySelector('option[value="${sessions.a}"]') &&
       !!${SEARCH}?.querySelector('option[value="${sessions.b}"]')`,
      12,
    );
    check(listed, 'both sessions can be chosen in the filter');
    if (!listed) return;

    await checkTimeMode(page, check, ids, sessions);
    await checkTextMode(page, check, ids, sessions);
    await checkSemanticMode(page, check, ids, sessions);
    await checkStoppedInPage(page, check, sessions);
    await checkFailureAndOrder(page, check, ids, sessions);
    await checkKeptAcrossTabs(page, check, ids, sessions);
    await clickTab(page, 'Timeline');
  } finally {
    await deleteSession(sessions.a);
    await deleteSession(sessions.b);
  }
}

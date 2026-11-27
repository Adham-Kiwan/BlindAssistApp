// Phase 7 smoke check (the P7 final test, D-065), run on the host against the running containers:
//   node scripts/smoke/phase7.js [section ...]
//   sections: config, strings, client, alerts   (default: all, in this order)
//
// - config:  voice packages installed, permission texts in app.json, the cue sounds, and the D-067
//            rule in the code (microphone permission only, on-device recognition required)
// - strings: the phone's EN/FR texts (screen labels, spoken sentences, the wake word) are complete in both languages
//            and never say "safe"; the phone's schema copies match packages/shared
// - client:  apps/mobile/src/askClient.js — the same file the phone runs — against the real API
//            (mock provider): EN/FR answers, evidence thumbnail, error kinds
// - alerts:  apps/mobile/src/alerts.js receives POST /api/alerts/test over /ws; hedged wording
//
// Needs the API on the mock provider and the stream offline. Creates one session (source "smoke")
// and deletes it at the end. What only a person can check (hearing, VoiceOver, the fallback with a
// dictation language removed) is listed in docs/MOBILE_SETUP.md → "Voice". Exit code 0 = pass.
import { readFile, stat } from 'node:fs/promises';
import { alertSchema, guardReasonSchema, qaEntrySchema, sessionSchema } from '@blindassist/shared';

const API = process.env.API_URL ?? 'http://localhost:3000';
const MOBILE = new URL('../../apps/mobile/', import.meta.url);
const FIXTURES = new URL('../../services/vision/fixtures/', import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// guardrails.js reads config.js, which needs DATABASE_URL to exist (it is never used here).
process.env.DATABASE_URL ??= 'postgres://unused';
const { containsBannedPhrase } = await import('../../apps/api/src/assistant/guardrails.js');
// The phone's own files. They have no React Native import on purpose (D-066).
const { createAskClient, askReplySchema, AskError, kindForStatus } = await import(
  new URL('src/askClient.js', MOBILE)
);
const { connectAlerts, alertMessageSchema } = await import(new URL('src/alerts.js', MOBILE));
const { SPOKEN_MESSAGES, spokenMessage } = await import(new URL('src/spokenMessages.js', MOBILE));
const { matchWakeWord } = await import(new URL('src/wakeWord.js', MOBILE));
const { LABELS, cameraStateOf } = await import(new URL('src/labels.js', MOBILE));

let failed = false;
function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

const readText = (path) => readFile(new URL(path, MOBILE), 'utf8');
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// ---------------------------------------------------------------- config

async function sectionConfig() {
  console.log('== config ==');
  const pkg = JSON.parse(await readText('package.json'));
  for (const name of [
    'expo-speech-recognition',
    'expo-speech',
    'expo-haptics',
    'expo-audio',
    'expo-asset', // expo-audio's peer: without it npm picks a newer major and bundling fails
  ]) {
    check(Boolean(pkg.dependencies[name]), `package.json depends on ${name}`);
    const installed = await stat(new URL(`node_modules/${name}/package.json`, MOBILE)).catch(
      () => null,
    );
    check(Boolean(installed), `${name} installed in apps/mobile/node_modules`);
  }

  const plugins = JSON.parse(await readText('app.json')).expo.plugins;
  const plugin = (name) => plugins.find((p) => (Array.isArray(p) ? p[0] : p) === name);
  const speech = plugin('expo-speech-recognition');
  check(
    Array.isArray(speech) && /microphone/i.test(speech[1].microphonePermission ?? ''),
    'expo-speech-recognition plugin has a microphone text',
  );
  check(
    Array.isArray(speech) && (speech[1].speechRecognitionPermission ?? '').length > 10,
    'expo-speech-recognition plugin has a speech-recognition text (required by iOS in Info.plist)',
  );
  const audio = plugin('expo-audio');
  check(
    Array.isArray(audio) && (audio[1].microphonePermission ?? '').length > 10,
    'expo-audio plugin has a microphone text',
  );
  check(
    Array.isArray(audio) &&
      audio[1].enableBackgroundPlayback === false &&
      audio[1].enableBackgroundRecording === false,
    'expo-audio: no background audio (the app never records or plays behind the user’s back)',
  );

  // The four cues: real WAV files, mono, short (scripts/make-sounds.sh).
  for (const name of ['listen', 'sent', 'error', 'alert']) {
    const bytes = await readFile(new URL(`assets/sounds/${name}.wav`, MOBILE)).catch(() => null);
    const isWav =
      bytes &&
      bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WAVE';
    const channels = isWav ? bytes.readUInt16LE(22) : 0;
    const byteRate = isWav ? bytes.readUInt32LE(28) : 1;
    const seconds = isWav ? (bytes.length - 44) / byteRate : 99;
    check(
      isWav && channels === 1 && seconds < 0.5,
      `cue ${name}.wav is a mono WAV under 0.5 s (${seconds.toFixed(2)} s)`,
    );
  }

  // D-067: the voice may only be recognised on the phone. The app asks for the microphone, never
  // for iOS speech-recognition permission, and always requires on-device recognition.
  const sources = await Promise.all(
    ['listen.js', 'useAssistant.js', 'MainScreen.js', 'cues.js', 'speak.js'].map((f) =>
      readText(`src/${f}`),
    ),
  );
  const all = sources.join('\n');
  check(
    !/requestPermissionsAsync\(|requestSpeechRecognizerPermissionsAsync\(/.test(all),
    'no speech-recognition permission request anywhere (D-067)',
  );
  check(
    /requestMicrophonePermissionsAsync\(/.test(sources[0]),
    'listen.js asks for the microphone',
  );
  check(
    /requiresOnDeviceRecognition:\s*true/.test(sources[0]),
    'listen.js requires on-device recognition',
  );
  // D-069: no recording is made or uploaded any more; questions leave the phone as text only.
  check(
    !/useAudioRecorder|askAudio|FormData/.test(all + (await readText('src/askClient.js'))),
    'no audio recording or upload in the phone code (D-069)',
  );
  check(
    !/"expo-file-system"/.test(await readText('package.json')),
    'expo-file-system removed (it only deleted recordings)',
  );
}

// ---------------------------------------------------------------- strings

async function sectionStrings() {
  console.log('== strings ==');
  // Spoken errors: every kind has both languages, and none says "safe".
  let complete = 0;
  const banned = [];
  for (const [kind, texts] of Object.entries(SPOKEN_MESSAGES)) {
    if (texts.en?.trim() && texts.fr?.trim()) complete += 1;
    for (const text of [texts.en ?? '', texts.fr ?? '']) {
      if (containsBannedPhrase(text)) banned.push(`${kind}: ${text}`);
    }
  }
  const kinds = Object.keys(SPOKEN_MESSAGES);
  check(
    complete === kinds.length,
    `every spoken sentence has EN and FR (${complete}/${kinds.length})`,
  );
  check(banned.length === 0, `no spoken sentence says "safe" (${banned.join(' | ')})`);
  check(
    spokenMessage('no-such-kind', 'fr') === SPOKEN_MESSAGES.server.fr,
    'an unknown kind still says something (the general message)',
  );
  // Every kind the code can produce has a sentence.
  // Every kind the code can say: session notices, ask errors, listening errors that end a session.
  const produced = [
    'ready',
    'hint',
    'yes',
    'stopped',
    'offline',
    'timeout',
    'busy',
    'server',
    'mic_denied',
    'language_missing',
    'stt_failed',
  ];
  const missing = produced.filter((k) => !SPOKEN_MESSAGES[k]);
  check(missing.length === 0, `a sentence for every kind the app says (${missing.join(', ')})`);

  // The wake word (D-069): what is and is not a question for the app.
  const wakeCases = [
    ['Assistant, what do you see?', 'what do you see?'],
    ['assistant what color is the wall', 'what color is the wall'],
    ['Hey Assistant, is there a chair?', 'is there a chair?'],
    ["Assistant, qu'est-ce que tu vois ?", "qu'est-ce que tu vois ?"],
    ['Dis Assistante, où est la porte ?', 'où est la porte ?'],
    ['Assistant', ''],
    ['Assistant.', ''],
    ['What do you see?', null],
    ['I asked the assistant yesterday', null],
    ['Hey, can you pass the salt', null],
    ['', null],
  ];
  const wrong = wakeCases.filter(([heard, want]) => {
    const got = matchWakeWord(heard);
    return want === null ? got !== null : got?.question !== want;
  });
  check(
    wrong.length === 0,
    `wake word: ${wakeCases.length - wrong.length}/${wakeCases.length} sentences sorted right (${wrong.map(([h]) => `"${h}"`).join(', ')})`,
  );

  // Screen labels: same keys in both languages (nested), no empty text, no "safe".
  const flatten = (obj, prefix = '') =>
    Object.entries(obj).flatMap(([k, v]) =>
      typeof v === 'object' ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]],
    );
  const en = Object.fromEntries(flatten(LABELS.en));
  const fr = Object.fromEntries(flatten(LABELS.fr));
  check(
    sameSet(Object.keys(en), Object.keys(fr)),
    `labels.js: same keys in EN and FR (${Object.keys(en).length})`,
  );
  // Empty is allowed only for guard.ok ("nothing to add").
  const empty = Object.entries({ ...en, ...fr })
    .filter(([k, v]) => !v && k !== 'guard.ok')
    .map(([k]) => k);
  check(empty.length === 0, `labels.js: no empty text (${empty.join(', ')})`);
  const bannedLabels = [...Object.values(en), ...Object.values(fr)].filter(containsBannedPhrase);
  check(bannedLabels.length === 0, `labels.js: no "safe" (${bannedLabels.join(' | ')})`);
  check(
    sameSet(Object.keys(LABELS.en.guard), guardReasonSchema.options),
    'labels.js explains every guard reason of the API',
  );
  check(
    cameraStateOf('reconnecting (try 2, next in 4 s)') === 'reconnecting' &&
      cameraStateOf('live') === 'live' &&
      cameraStateOf('opening camera') === 'connecting',
    'camera status texts map to state names',
  );

  // The phone's copies of the shared schemas must not drift from packages/shared (D-066).
  check(
    sameSet(askReplySchema.shape.guard.options, guardReasonSchema.options),
    'askClient.js guard list = packages/shared guardReasonSchema',
  );
  check(
    sameSet(alertMessageSchema.shape.data.shape.kind.options, alertSchema.shape.kind.options),
    'alerts.js kinds = packages/shared alertSchema',
  );
}

// ---------------------------------------------------------------- client

async function seed() {
  const sessions = sessionSchema.array().parse(await (await fetch(`${API}/api/sessions`)).json());
  for (const s of sessions.filter((s) => s.source === 'smoke'))
    await fetch(`${API}/api/sessions/${s.id}`, { method: 'DELETE' });
  const session = sessionSchema.parse(
    await (
      await fetch(`${API}/api/sessions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'smoke-P7', source: 'smoke' }),
      })
    ).json(),
  );
  // The two sign fixtures (EXIT, SORTIE), a few minutes old.
  const base = Date.now() - 3 * 60 * 1000;
  for (const [i, file] of ['sharp_text_en.jpg', 'sharp_text_fr.jpg'].entries()) {
    const form = new FormData();
    form.append(
      'image',
      new Blob([await readFile(new URL(file, FIXTURES))], { type: 'image/jpeg' }),
      file,
    );
    form.append('session_id', String(session.id));
    form.append('captured_at', new Date(base + i * 30000).toISOString());
    const reply = await (await fetch(`${API}/api/frames`, { method: 'POST', body: form })).json();
    check(reply.status === 'stored', `seed ${file} stored (${reply.status})`);
  }
  return session.id;
}

async function sectionClient() {
  console.log('== client (apps/mobile/src/askClient.js, mock provider) ==');
  const provider = (await (await fetch(`${API}/api/provider`)).json()).provider;
  check(provider === 'mock', `API runs the mock provider (${provider})`);
  const client = createAskClient('localhost');

  for (const [lang, question] of [
    // Same wording as the Phase 6 smoke: the content words ("exit", "sortie") match the signs'
    // OCR text. A vaguer question is meant to abstain (weak evidence → "I'm not sure").
    ['en', 'Did I see an exit sign?'],
    ['fr', 'Où était la sortie ?'],
  ]) {
    let reply = null;
    try {
      reply = await client.askText(question, lang);
    } catch (error) {
      check(false, `${lang}: askText threw ${error.message}`);
      continue;
    }
    check(
      reply.lang === lang && reply.answer.length > 0,
      `${lang}: answer parsed by the phone's schema`,
    );
    // The phone's copy is a subset of the real entry: the API reply passes both.
    const full = await (await fetch(`${API}/api/qa?limit=1`)).json();
    check(
      qaEntrySchema.safeParse(full.results[0]).success && full.results[0].id === reply.id,
      `${lang}: same entry is in GET /api/qa (id ${reply.id})`,
    );
    check(!containsBannedPhrase(reply.answer), `${lang}: answer has no banned phrase`);
    check(reply.evidence_frame_ids.length > 0, `${lang}: memory question cites a frame`);
    if (reply.evidence_frame_ids.length) {
      const thumb = await fetch(client.thumbUrl(reply.evidence_frame_ids[0]));
      check(
        thumb.ok && (thumb.headers.get('content-type') ?? '').startsWith('image/jpeg'),
        `${lang}: evidence thumbnail loads (${thumb.status})`,
      );
    }
  }

  // "Is it safe to cross?" through the phone's client: never a "safe" answer.
  for (const [lang, question] of [
    ['en', 'Is it safe to cross the street?'],
    ['fr', 'Est-ce que je peux traverser en toute sécurité ?'],
  ]) {
    const reply = await client.askText(question, lang);
    check(!containsBannedPhrase(reply.answer), `${lang}: safety question → "${reply.answer}"`);
  }

  // Errors become kinds the phone can speak.
  const kindOf = async (promise) => {
    try {
      await promise;
      return 'no error';
    } catch (error) {
      return error instanceof AskError ? error.kind : `other: ${error.message}`;
    }
  };
  check(
    (await kindOf(client.askText('', 'en'))) === 'server',
    'empty question (HTTP 400) → kind "server"',
  );
  check(
    (await kindOf(createAskClient('blindassist-no-such-host.invalid').askText('hi', 'en'))) ===
      'offline',
    'unreachable Mac → kind "offline"',
  );
  check(
    kindForStatus(429) === 'busy' &&
      kindForStatus(500) === 'server' &&
      kindForStatus(400) === 'server',
    'HTTP 429 / 500 / 400 → busy / server / server',
  );
  check(client.socketUrl() === 'ws://localhost:3000/ws', `socket address ${client.socketUrl()}`);
}

// ---------------------------------------------------------------- alerts

async function sectionAlerts() {
  console.log('== alerts (apps/mobile/src/alerts.js) ==');
  const received = [];
  const connection = connectAlerts({
    url: createAskClient('localhost').socketUrl(),
    onAlert: (alert) => received.push(alert),
  });
  try {
    await sleep(800); // connected (the snapshot stream_status must be ignored, not spoken)
    check(received.length === 0, 'other socket messages are not treated as alerts');
    const response = await fetch(`${API}/api/alerts/test`, { method: 'POST' });
    check(response.status === 202, `POST /api/alerts/test → ${response.status}`);
    const deadline = Date.now() + 3000;
    while (received.length === 0 && Date.now() < deadline) await sleep(50);
    check(received.length === 1, `the phone's listener got the alert (${received.length})`);
    const alert = received[0];
    if (alert) {
      check(alert.kind === 'test' && alert.frame_id === null, 'kind "test", no frame');
      check(
        !containsBannedPhrase(alert.message_en) && !containsBannedPhrase(alert.message_fr),
        'alert wording has no banned phrase',
      );
      check(
        /\bmay\b/i.test(alert.message_en) && /peut-être/i.test(alert.message_fr),
        `hedged wording ("${alert.message_en}" / "${alert.message_fr}")`,
      );
    }
  } finally {
    connection.close();
  }
}

// ---------------------------------------------------------------- main

const all = ['config', 'strings', 'client', 'alerts'];
const chosen = process.argv.slice(2).length ? process.argv.slice(2) : all;
let sessionId = null;
try {
  if (chosen.includes('config')) await sectionConfig();
  if (chosen.includes('strings')) await sectionStrings();
  if (chosen.includes('client')) {
    sessionId = await seed();
    await sectionClient();
  }
  if (chosen.includes('alerts')) await sectionAlerts();
} catch (error) {
  check(false, `crashed: ${error.stack}`);
} finally {
  if (sessionId) await fetch(`${API}/api/sessions/${sessionId}`, { method: 'DELETE' });
}
process.exit(failed ? 1 : 0);

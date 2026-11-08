// Guided device check for P4-T05: picture format, keep-awake, and every way the stream can drop.
//   node scripts/smoke/phase4-reconnect.js        (from the repo root, about 8 minutes)
// Needs a person at the iPhone, so it is NOT part of `make verify`. Needs Docker and ffprobe.
// It restarts and stops the mediamtx container, and always starts it again at the end.
// Limits are from the P4-T05 plan and were fixed before the first run. Exit code 1 = a check failed.
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import {
  measureFps,
  probe,
  rtspUrl,
  sleep,
  streamKinds,
  streamStatus,
  waitStatus,
} from './streamHelpers.js';

const FPS_MIN = 12;
const FPS_MAX = 16;

const terminal = createInterface({ input: process.stdin, output: process.stdout });
let failed = false;

function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

async function pressEnter(instruction) {
  await terminal.question(`\n  >>> ${instruction}\n  Press Enter when done. `);
}

function compose(action) {
  spawnSync('docker', ['compose', action, 'mediamtx'], { stdio: 'ignore' });
}

const notLive = (s) => s.state !== 'live';

/** Live in a session other than `oldSession`: proves the sampler lost the stream and got it back. */
function backLive(oldSession, seconds) {
  return waitStatus((s) => s.state === 'live' && s.session_id !== oldSession, seconds);
}

async function checkFormat(url) {
  console.log('\n== Picture format ==');
  const [codec, width, height] = (await probe(url)).split(',');
  check(codec === 'h264', `codec is h264 (${codec})`);
  const size = [Number(width), Number(height)].sort((a, b) => a - b).join('x');
  check(size === '480x640', `picture is 640×480 in either orientation (${width}x${height})`);
  const kinds = await streamKinds(url);
  check(kinds.join() === 'video', `video only, no audio track (${kinds.join() || 'nothing'})`);
  const fps = await measureFps(url, 10);
  check(fps >= FPS_MIN && fps <= FPS_MAX, `${FPS_MIN}–${FPS_MAX} fps (measured ${fps.toFixed(1)})`);
}

async function checkKeepAwake() {
  console.log('\n== Keep-awake ==');
  await pressEnter('Set iPhone Auto-Lock to 30 seconds, then do NOT touch the phone for 60 s.');
  const start = await streamStatus();
  let stayedLive = start.state === 'live';
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    if ((await streamStatus()).state !== 'live') stayedLive = false;
  }
  const end = await streamStatus();
  check(stayedLive, 'stream stayed live for 60 s without touching the phone');
  check(end.session_id === start.session_id, 'still the same session');
  check(
    end.counts.received > start.counts.received,
    `frames kept arriving (${start.counts.received} → ${end.counts.received})`,
  );
}

async function checkServerRestart() {
  console.log('\n== Server restart (do not touch the phone) ==');
  const before = await streamStatus();
  compose('restart');
  const after = await backLive(before.session_id, 40);
  check(
    after.state === 'live' && after.session_id !== before.session_id,
    `live again in a new session within 40 s (session ${before.session_id} → ${after.session_id})`,
  );
}

async function checkWifiDrop() {
  console.log('\n== Wi-Fi drop ==');
  const before = await streamStatus();
  await pressEnter(
    'Turn the iPhone Wi-Fi OFF in the Settings app. Leave BlindAssist otherwise alone.',
  );
  const down = await waitStatus(notLive, 60);
  check(notLive(down), `server saw the stream drop (${down.state})`);
  await sleep(20000);
  await pressEnter(
    'Turn the Wi-Fi back ON and reopen BlindAssist if you left it. Do not tap Start.',
  );
  const after = await backLive(before.session_id, 60);
  check(after.state === 'live', `live again within 60 s, no tap (${after.state})`);
}

/** Leave the app, then come back. D-052: the stream must really end, then really restart. */
async function checkLeaveAndReturn(title, leave, comeBack) {
  console.log(`\n== ${title} ==`);
  const before = await streamStatus();
  await pressEnter(leave);
  const down = await waitStatus(notLive, 20);
  check(notLive(down), `server saw the stream end while the app was away (${down.state})`);
  await sleep(10000);
  await pressEnter(comeBack);
  const after = await backLive(before.session_id, 30);
  check(after.state === 'live', `live in a new session within 30 s of returning (${after.state})`);
  const startCount = (await streamStatus()).counts.received;
  await sleep(5000);
  const endCount = (await streamStatus()).counts.received;
  check(endCount > startCount, `frames are arriving again (${startCount} → ${endCount})`);
}

async function checkStopDuringRetries() {
  console.log('\n== Stop while reconnecting ==');
  compose('stop');
  const down = await waitStatus(notLive, 30);
  check(notLive(down), `server stopped, stream down (${down.state})`);
  await pressEnter('When the phone says "reconnecting", tap Stop.');
  compose('start');
  let stayedDown = true;
  for (let i = 0; i < 25; i++) {
    await sleep(1000);
    if ((await streamStatus()).state === 'live') stayedDown = false;
  }
  check(stayedDown, 'phone did not come back in the 25 s after the server returned');
}

console.log('== P4-T05 device check ==');
console.log('Open BlindAssist, make sure Settings are saved, and tap Start. Waiting up to 90 s…');
const first = await waitStatus((s) => s.state === 'live', 90);
check(first.state === 'live', `stream is live (${first.state})`);
if (first.state !== 'live') process.exit(1);

try {
  // Reading is open on the LAN (D-036), so no credentials are needed here.
  await checkFormat(rtspUrl('live', null));
  await checkKeepAwake();
  await checkServerRestart();
  await checkWifiDrop();
  await checkLeaveAndReturn(
    'App in background',
    'Go to the Home Screen. Leave BlindAssist closed until asked.',
    'Open BlindAssist again. Do not tap Start.',
  );
  await checkLeaveAndReturn(
    'Phone locked',
    'Lock the iPhone with the side button. Leave it locked until asked.',
    'Unlock the iPhone, back into BlindAssist. Do not tap Start.',
  );
  await checkStopDuringRetries();
} finally {
  compose('start'); // never leave MediaMTX stopped, even if a step crashed
  terminal.close();
}

console.log(failed ? '\nFAILED: see the FAIL lines above' : '\nAll scripted checks passed');
process.exit(failed ? 1 : 0);

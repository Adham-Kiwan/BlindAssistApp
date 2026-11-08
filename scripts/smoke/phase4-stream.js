// Phone stream check (P4-T04): proves video from the iPhone reaches MediaMTX and the sampler.
//   node scripts/smoke/phase4-stream.js        (from the repo root)
// Needs a person at the phone to tap Start and Stop, so it is NOT part of `make verify`.
// Needs ffmpeg + ffprobe on the host. Exit code 1 = at least one check failed.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probe, rtspUrl, sleep, streamStatus, waitStatus } from './streamHelpers.js';

let failed = false;
function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

/** Save one picture from the stream, so a person can see which way up the frames arrive. */
function saveOneFrame(url) {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'blindassist-phone-')), 'frame.jpg');
  const args = ['-hide_banner', '-loglevel', 'error', '-rtsp_transport', 'tcp', '-i', url];
  args.push('-frames:v', '1', '-y', file);
  spawnSync('ffmpeg', args, { timeout: 15000 });
  return existsSync(file) ? file : null;
}

console.log('== Phone stream ==');
const before = await streamStatus();
if (before.state !== 'offline') {
  console.log(
    `  FAIL  stream must be offline before the test (it is ${before.state}): stop other publishers`,
  );
  process.exit(1);
}

console.log('  Tap Start on the phone now (waiting up to 90 s)…');
const live = await waitStatus((s) => s.state === 'live', 90);
check(live.state === 'live', `sampler reports live (state: ${live.state})`);
if (live.state !== 'live') process.exit(1);
check(live.session_id !== null, `a session is open (id ${live.session_id})`);

// Reading is open on the LAN (D-036), so no credentials are needed here.
const url = rtspUrl('live', null);
const info = await probe(url);
const [codec, width, height] = info.split(',');
check(codec === 'h264', `MediaMTX carries h264 (ffprobe: ${info || 'nothing'})`);
console.log(`  INFO  picture size ${width}x${height}`);

const receivedAtStart = (await streamStatus()).counts.received;
await sleep(10000);
const receivedAfter = (await streamStatus()).counts.received;
check(
  receivedAfter > receivedAtStart,
  `frames keep arriving (${receivedAtStart} → ${receivedAfter} in 10 s)`,
);

const frame = saveOneFrame(url);
check(frame !== null, `one frame saved: ${frame ?? 'none'}`);

console.log('  Tap Stop on the phone now (waiting up to 60 s)…');
const after = await waitStatus((s) => s.state === 'offline', 60);
check(after.state === 'offline', `sampler reports offline after Stop (state: ${after.state})`);

process.exit(failed ? 1 : 0);

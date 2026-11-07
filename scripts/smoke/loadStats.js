// P3-T06 (D-044): measuring the live pipeline under load — delays and CPU/memory per container.
// Used by the full measurement (scripts/measure/stream-load.js) and by the short `load` section of
// scripts/smoke/phase3.js. See docs/services/streaming.md → "Latency and CPU under load".
//
// Three delays are measured, each with one clock only, so no clock synchronisation is needed:
// - stream delay: host publishes → MediaMTX → host reads it back over RTSP (both times = Mac clock)
// - pipeline delay: JPEG out of the sampler's ffmpeg → frame stored and announced on /ws
//   (both times = API clock: `data.captured_at` and `at` of the frame_stored event)
// - vision stages: what the vision service itself measured for each stored frame (in the DB)
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import {
  RTSP,
  offlineAndSettled,
  openEvents,
  postSettings,
  rtspUrl,
  sleep,
  startPublisher,
  stopPublisher,
  streamStatus,
  waitStatus,
} from './streamHelpers.js';

/**
 * Nearest-rank percentile: sort, then take the value at position ceil(p% × n).
 * p50 = the typical value, p95 = 19 out of 20 values are at or below it.
 * @param {number[]} values
 * @param {number} p  0–100
 */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

/** { n, p50, p95, max } of a list of milliseconds, rounded to whole ms. */
export function summarize(values) {
  const round = (v) => (v === null ? null : Math.round(v));
  return {
    n: values.length,
    p50: round(percentile(values, 50)),
    p95: round(percentile(values, 95)),
    max: round(values.length ? Math.max(...values) : null),
  };
}

/** "82.96MiB" / "1.2GiB" / "512KiB" / "0B" (docker stats memory) → megabytes (MiB). */
export function toMB(text) {
  const match = /^([\d.]+)\s*([KMG]?i?B)$/.exec(text.trim());
  if (!match) return 0;
  const factor = {
    B: 1 / 1048576,
    KiB: 1 / 1024,
    MiB: 1,
    GiB: 1024,
    kB: 1 / 1024,
    MB: 1,
    GB: 1024,
  };
  return Number(match[1]) * (factor[match[2]] ?? 0);
}

/** execFile as a promise: runs a program and resolves with { stdout, stderr } without blocking. */
const run = promisify(execFile);

/** Short container name: "blindassist-vision-1" → "vision". */
const shortName = (name) => name.replace(/^blindassist-/, '').replace(/-\d+$/, '');

/**
 * One `docker stats` snapshot. CPU% is "percent of one CPU" (200% = two CPUs busy), averaged by
 * Docker over about one second. Takes ~2 s to run (Docker waits for two readings).
 * Asynchronous on purpose: a synchronous call in a loop would freeze every timer of the script.
 * @returns {Promise<{ name: string, cpu: number, memMB: number }[]>}
 */
export async function dockerStatsOnce() {
  const { stdout: out } = await run('docker', ['stats', '--no-stream', '--format', '{{json .}}']);
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((row) => row.Name.startsWith('blindassist-'))
    .map((row) => ({
      name: shortName(row.Name),
      cpu: Number.parseFloat(row.CPUPerc),
      memMB: toMB(row.MemUsage.split('/')[0]),
    }));
}

/**
 * CPU% of the Docker Desktop virtual machine as macOS sees it (the number that makes the Mac warm).
 * macOS `ps` reports a decaying average over the last seconds, which is fine for a trend.
 */
export async function macVmCpu() {
  const { stdout: out } = await run('ps', ['-A', '-o', '%cpu=,comm=']);
  const line = out.split('\n').find((l) => l.includes('com.apple.Virtualization.VirtualMachine'));
  return line ? Number.parseFloat(line) : null;
}

/** CPU and memory caps per container from `docker inspect` (null = no cap) + the VM's CPU count. */
export function containerCaps() {
  const ids = spawnSync('docker', ['compose', 'ps', '-q'], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter(Boolean);
  const format = '{{.Name}} {{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}';
  const out = spawnSync('docker', ['inspect', '--format', format, ...ids], { encoding: 'utf8' });
  const vmCpus = Number(
    spawnSync('docker', ['info', '--format', '{{.NCPU}}'], { encoding: 'utf8' }).stdout,
  );
  const caps = {};
  for (const line of out.stdout.split('\n').filter(Boolean)) {
    const [name, nanoCpus, memory] = line.split(' ');
    caps[shortName(name.replace(/^\//, ''))] = {
      cpus: Number(nanoCpus) ? Number(nanoCpus) / 1e9 : null,
      memMB: Number(memory) ? Number(memory) / 1048576 : null,
    };
  }
  return { vmCpus, caps };
}

/**
 * Take `docker stats` snapshots in a loop until stop() is called.
 * stop() returns, per container, the average and peak CPU% and the peak memory, plus the Mac VM CPU.
 */
export function startResourceSampler() {
  const samples = [];
  const vm = [];
  let running = true;
  const loop = (async () => {
    while (running) {
      samples.push(...(await dockerStatsOnce())); // ~2 s per round
      const cpu = await macVmCpu();
      if (cpu !== null) vm.push(cpu);
    }
  })();
  return {
    async stop() {
      running = false;
      await loop;
      const byName = {};
      for (const s of samples) (byName[s.name] ??= []).push(s);
      const containers = {};
      for (const [name, list] of Object.entries(byName)) {
        const cpus = list.map((s) => s.cpu);
        containers[name] = {
          cpu_avg: Math.round(cpus.reduce((a, b) => a + b, 0) / cpus.length),
          cpu_peak: Math.round(Math.max(...cpus)),
          mem_peak_mb: Math.round(Math.max(...list.map((s) => s.memMB))),
        };
      }
      const vmAvg = vm.length ? Math.round(vm.reduce((a, b) => a + b, 0) / vm.length) : null;
      return {
        rounds: samples.length ? samples.length / Object.keys(byName).length : 0,
        containers,
        mac_vm_cpu: { avg: vmAvg, peak: vm.length ? Math.round(Math.max(...vm)) : null },
      };
    },
  };
}

/** The black/white picture switches every HALF seconds (one full cycle = 2 × HALF). */
const HALF = 1.5;

/**
 * Read an ffmpeg's stderr line by line and call onLine(line, hostMs) with the Mac time each line
 * arrived. ffmpeg writes its log unbuffered, so the arrival time ≈ the moment it handled the frame.
 */
function onStderrLines(child, onLine) {
  createInterface({ input: child.stderr }).on('line', (line) => onLine(line, performance.now()));
}

/**
 * Stream delay: how long a picture takes from the publisher, through MediaMTX, out of its RTSP
 * output — the path the sampler reads. The publisher's picture is black, then white, switching
 * every 1.5 s. A reader prints the average brightness of every frame it decodes.
 * delay = Mac time the reader saw the switch − Mac time the publisher sent that switch.
 * The publisher's time comes from its `showinfo` filter, which logs each frame just before encoding
 * (with -re, frames go out in real time). Each seen switch is paired with the latest sent switch in
 * the same direction, so this works for any delay below one cycle (3 s).
 * The live sampler, if running, also gets these frames; plain black/white has no contrast, so vision
 * drops them quickly (they are never stored).
 * `lowDelay` = decode like the sampler does (one decoder thread, low-delay mode, D-044). Without it,
 * ffmpeg's default frame-threaded H.264 decoder holds several frames back (~0.5 s measured).
 * The first switch the reader sees is skipped: it still includes the reader's start-up.
 * @param {number} seconds  how long to publish
 * @param {{ lowDelay?: boolean }} [options]
 * @returns {Promise<number[]>} one delay in ms per switch seen
 */
export async function measureStreamDelay(seconds, { lowDelay = true } = {}) {
  const sent = []; // { at, bright }
  const seen = [];
  const picture =
    `color=c=black:s=640x480:r=15,format=yuv420p,` +
    `geq=lum='if(lt(mod(T\\,${2 * HALF})\\,${HALF})\\,16\\,235)':cb=128:cr=128,showinfo`;
  // prettier-ignore
  const publisher = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'info', '-re', '-f', 'lavfi', '-t', String(seconds), '-i', picture,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p',
    '-g', '15', '-f', 'rtsp', '-rtsp_transport', 'tcp', rtspUrl('live'),
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let lastSent = null;
  onStderrLines(publisher, (line, at) => {
    const match = /showinfo.*pts_time:([\d.]+)/.exec(line);
    if (!match) return;
    const bright = Number(match[1]) % (2 * HALF) >= HALF; // same rule as the geq expression
    if (lastSent !== null && bright !== lastSent) sent.push({ at, bright });
    lastSent = bright;
  });
  const publisherDone = new Promise((resolve) => publisher.on('exit', resolve));

  await sleep(2000); // let MediaMTX register the stream before reading it
  const decode = lowDelay ? ['-threads', '1', '-flags', 'low_delay'] : [];
  // prettier-ignore
  const reader = spawn('ffmpeg', [
    '-hide_banner', '-loglevel', 'info', ...decode, '-rtsp_transport', 'tcp', '-i', `${RTSP}/live`, '-an',
    '-vf', 'signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG', '-f', 'null', '-',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let lastSeen = null;
  onStderrLines(reader, (line, at) => {
    const match = /lavfi\.signalstats\.YAVG=([\d.]+)/.exec(line);
    if (!match) return;
    const bright = Number(match[1]) > 128; // black ≈ 16, white ≈ 235
    if (lastSeen !== null && bright !== lastSeen) seen.push({ at, bright });
    lastSeen = bright;
  });

  await publisherDone;
  await sleep(1000);
  reader.kill('SIGKILL');

  const delays = [];
  for (const s of seen.slice(1)) {
    const match = sent.filter((p) => p.bright === s.bright && p.at <= s.at).at(-1);
    if (match && s.at - match.at < 2 * HALF * 1000) delays.push(s.at - match.at);
  }
  return delays;
}

/**
 * Per-stage vision timings (ms) of the frames stored in these sessions, read from the database
 * (frames.vision_timings_ms; the public frame JSON does not carry them). Read-only query.
 * @param {number[]} sessionIds
 * @returns {Record<string, {n:number,p50:number|null,p95:number|null,max:number|null}>}
 */
export function visionStageTimings(sessionIds) {
  if (sessionIds.length === 0) return {};
  const ids = sessionIds.map(Number).join(','); // numbers only: safe to put in the SQL text
  const sql = `SELECT vision_timings_ms FROM frames WHERE session_id IN (${ids})`;
  // prettier-ignore
  const out = spawnSync('docker', [
    'compose', 'exec', '-T', 'postgres', 'sh', '-c',
    `psql -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "${sql}"`,
  ], { encoding: 'utf8' }).stdout;
  const byStage = {};
  for (const line of out.split('\n').filter(Boolean)) {
    for (const [stage, ms] of Object.entries(JSON.parse(line))) {
      if (typeof ms === 'number') (byStage[stage] ??= []).push(ms);
    }
  }
  return Object.fromEntries(Object.entries(byStage).map(([k, v]) => [k, summarize(v)]));
}

/** The sampler counters that changed between two GET /api/stream replies. */
function countsDiff(before, after) {
  return Object.fromEntries(
    Object.keys(after.counts).map((key) => [key, after.counts[key] - before.counts[key]]),
  );
}

/**
 * Run one load scenario and measure it:
 * 1. apply the sampler settings, wait for an idle sampler;
 * 2. start the publisher (or nothing, for "idle") and wait until the sampler is live;
 * 3. sample CPU/memory for `seconds` (or until the publisher's video ends);
 * 4. stop, wait until every frame has an outcome, collect delays and counters.
 * Session ids seen on /ws are returned so the caller can delete the test data.
 * @param {{ name: string, input: string[]|null, settings?: {fps?: number, eco?: boolean}, seconds: number }} scenario
 */
export async function measureScenario({ name, input, settings = {}, seconds }) {
  await postSettings({ fps: 1, eco: false, ...settings });
  await waitStatus(offlineAndSettled, 30);
  const events = openEvents();
  await events.opened;
  const before = await streamStatus();

  let publisher = null;
  let live = true;
  if (input) {
    publisher = startPublisher(rtspUrl('live'), input);
    live = (await waitStatus((s) => s.state === 'live', 25)).state === 'live';
  }
  const startedAt = new Date().toISOString();
  const resources = startResourceSampler();
  const ended = publisher ? publisher.done : new Promise(() => {});
  await Promise.race([sleep(seconds * 1000), ended]);
  const usage = await resources.stop();
  if (publisher) await stopPublisher(publisher);
  const after = await waitStatus(offlineAndSettled, 30);
  await sleep(500); // the last frame_stored message may still be on its way
  events.socket.close();

  // Delays of frames captured inside the measured window only.
  const stored = events.messages.filter(
    (m) => m.type === 'frame_stored' && m.data.captured_at >= startedAt,
  );
  const pipeline = stored.map((m) => Date.parse(m.at) - Date.parse(m.data.captured_at));
  const sessionIds = new Set();
  for (const m of events.messages) {
    const id = m.data.session_id;
    if (typeof id === 'number') sessionIds.add(id);
  }
  return {
    name,
    fps: after.fps,
    eco: after.eco,
    seconds,
    live,
    counts: countsDiff(before, after),
    pipeline_ms: summarize(pipeline),
    vision_stages_ms: visionStageTimings([...sessionIds]),
    invalid_messages: events.invalid.length,
    ...usage,
    sessionIds: [...sessionIds],
  };
}

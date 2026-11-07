// P3-T06 (D-044): full load measurement of the live pipeline, run on the host against the running
// containers:
//   node scripts/measure/stream-load.js
// Takes about 6 minutes. Needs ffmpeg on the host. It publishes test video to MediaMTX (the phone's
// role), measures delays and CPU/memory per scenario, prints a markdown table, writes the raw numbers
// to docs/services/streaming-load.json and deletes the test sessions it created.
// The method is explained in docs/services/streaming.md → "Latency and CPU under load".
import { writeFile } from 'node:fs/promises';
import {
  containerCaps,
  measureScenario,
  measureStreamDelay,
  summarize,
} from '../smoke/loadStats.js';
import { API, postSettings, rotatingSignInput, slideshowInput } from '../smoke/streamHelpers.js';

const OUT = new URL('../../docs/services/streaming-load.json', import.meta.url).pathname;

// A walk-like mix: signs, a street, a flower, a blurry and a dark picture, a near-duplicate.
const WALK = [
  'sharp_text_en',
  'bus',
  'flower',
  'mild_blur',
  'sharp_text_fr',
  'china',
  'dark',
  'duplicate',
  'blurry',
  'very_dark',
];

const SCENARIOS = [
  { name: 'idle (nothing published)', input: null, seconds: 30 },
  { name: '1 fps, realistic walk (slideshow)', input: slideshowInput(WALK), seconds: 60 },
  {
    name: '1 fps, worst case (rotating sign, OCR every frame)',
    input: rotatingSignInput(120),
    seconds: 60,
  },
  {
    name: 'eco 0.33 fps, rotating sign',
    input: rotatingSignInput(120),
    settings: { eco: true },
    seconds: 60,
  },
  {
    name: '5 fps overload, rotating sign',
    input: rotatingSignInput(120),
    settings: { fps: 5 },
    seconds: 60,
  },
];

console.log('stream delay (black/white switches), default decoder vs low-delay decoder…');
const defaultDecode = summarize(await measureStreamDelay(20, { lowDelay: false }));
const lowDelayDecode = summarize(await measureStreamDelay(20, { lowDelay: true }));
console.log(`  default p50 ${defaultDecode.p50} ms, low-delay p50 ${lowDelayDecode.p50} ms`);

const results = [];
for (const scenario of SCENARIOS) {
  console.log(`scenario: ${scenario.name} …`);
  results.push(await measureScenario(scenario));
}
await postSettings({ fps: 1, eco: false }); // back to the normal settings

// Test data out of the database (extra frames would disturb the phase-2 search smoke).
const sessionIds = new Set(results.flatMap((r) => r.sessionIds));
let deleted = 0;
for (const id of sessionIds) {
  const reply = await fetch(`${API}/api/sessions/${id}`, { method: 'DELETE' });
  if (reply.status === 204) deleted += 1;
}
console.log(`deleted ${deleted}/${sessionIds.size} test sessions`);

const report = {
  measured_at: new Date().toISOString(),
  machine: 'MacBook M3 16 GB, Docker Desktop VM (8 CPUs, 7.7 GB), CPU-only vision',
  ...containerCaps(),
  stream_delay_ms: { default_decoder: defaultDecode, low_delay_decoder: lowDelayDecode },
  scenarios: results, // sessionIds are kept: they tell Phase 9 which (now deleted) sessions were used
};
await writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`);

// Markdown tables to paste into docs/services/streaming.md.
const cpu = (r, name) => {
  const c = r.containers[name];
  return c ? `${c.cpu_avg} / ${c.cpu_peak}` : '-';
};
const ms = (s) => (s.n ? `${s.p50} / ${s.p95}` : '-');
console.log('\n| Scenario | received / stored / dropped / dropped_busy | pipeline ms p50 / p95 |');
console.log('| --- | --- | --- |');
for (const r of results) {
  const c = r.counts;
  console.log(
    `| ${r.name} | ${c.received} / ${c.stored} / ${c.dropped} / ${c.dropped_busy} | ${ms(r.pipeline_ms)} |`,
  );
}
console.log(
  '\n| Scenario | vision CPU % avg / peak | api | mediamtx | postgres | vision mem peak MB | Mac VM CPU % avg / peak |',
);
console.log('| --- | --- | --- | --- | --- | --- | --- |');
for (const r of results) {
  const vm = r.mac_vm_cpu;
  console.log(
    `| ${r.name} | ${cpu(r, 'vision')} | ${cpu(r, 'api')} | ${cpu(r, 'mediamtx')} | ${cpu(r, 'postgres')} | ` +
      `${r.containers.vision?.mem_peak_mb ?? '-'} | ${vm.avg} / ${vm.peak} |`,
  );
}
console.log(`\nmemory peaks (MB):`);
for (const r of results) {
  const mem = Object.entries(r.containers).map(([n, c]) => `${n} ${c.mem_peak_mb}`);
  console.log(`  ${r.name}: ${mem.join(', ')}`);
}
console.log(`\nwrote ${OUT}`);
process.exit(0);

// Demo fallback video source (P10-T06): when the phone cannot stream, the Mac plays the phone.
//
//   node scripts/demo/slideshow.js          one pass (~45 s), then the stream goes offline
//   node scripts/demo/slideshow.js --loop   start again after each pass, until Ctrl+C
//
// ffmpeg publishes the evaluation frames (the private iPhone photos when they are on this Mac, otherwise
// the drawn placeholders, D-095) to MediaMTX over RTSP with the publish password from .env, exactly where the
// phone would publish. The API cannot tell the difference: it samples, stores, answers and warns as usual.
// Each picture stays 5 s on screen, so at 1 fps the sampler keeps the first frame and drops the next ones
// as duplicates, which still count for the door/obstacle warnings (2 of the last 3 frames, D-075).
// Reuses the Phase 3 smoke-check helpers. Needs ffmpeg on the Mac (brew install ffmpeg).
import { fileURLToPath } from 'node:url';
import { FRAMES_DIR } from '../eval/framesDir.js';
import { rtspUrl, slideshowInput, startPublisher, stopPublisher } from '../smoke/streamHelpers.js';

// One frame per scene, in the order of the demo script (docs/DEMO.md). Frames labelled "person" are left out.
const SCENES = [
  ['035', 'bed: nothing to report (no warning)'],
  ['010', 'door with "EXIT / PUSH TO OPEN": closed-door warning, a sign to read'],
  ['030', 'backpack on the floor: obstacle warning'],
  ['069', '"MEETING AT 3 PM / RÉUNION À 15 H": a bilingual sign to ask about later'],
  ['075', '"ROOM 12"'],
  ['079', '"SORTIE / TIREZ": a French sign'],
];

const loop = process.argv.includes('--loop');
let current = null;
let stopping = false;

process.on('SIGINT', async () => {
  stopping = true;
  if (current) await stopPublisher(current);
  console.log('\nSlideshow stopped. The API notices within ~5 s and ends the session.');
  process.exit(0);
});

do {
  console.log('Publishing to rtsp://…/live (12 s grey lead-in, then 5 s per scene):');
  SCENES.forEach(([file, what]) => console.log(`  ${file}.jpg  ${what}`));
  current = startPublisher(
    rtspUrl('live'),
    slideshowInput(
      SCENES.map(([file]) => file),
      fileURLToPath(FRAMES_DIR),
    ),
  );
  const code = await current.done;
  if (code !== 0 && !stopping) {
    // Wrong password, MediaMTX down, or ffmpeg missing: say so instead of looping on an error.
    console.error(`ffmpeg stopped with code ${code}:\n${current.stderr()}`);
    console.error(
      'Check: make ps (mediamtx up?), PUBLISH_USER / PUBLISH_PASS in .env, brew install ffmpeg.',
    );
    process.exit(1);
  }
} while (loop && !stopping);

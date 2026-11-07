// P2-T02 verify: run inside the api container (that is where sharp and the frames volume are):
//   docker compose exec -T api node apps/api/scripts/check-storage.js
// Writes a generated frame, reads it back, checks the thumbnail, deletes it. Exit code 1 = failure.
import { access } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { config } from '../src/config.js';
import { deleteSessionDir, readFrameFile, writeFrame } from '../src/storage/frameFiles.js';
import { THUMB_WIDTH, imageInfo } from '../src/storage/thumbnail.js';

// A session id far above anything real, so the check never touches real frames.
const TEST_SESSION = 999_999_999;
let failed = false;

function check(ok, message) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

async function exists(relativePath) {
  return access(path.join(config.FRAMES_DIR, relativePath)).then(
    () => true,
    () => false,
  );
}

// A 640x480 test image, like a sampled camera frame.
const image = await sharp({
  create: { width: 640, height: 480, channels: 3, background: { r: 30, g: 120, b: 60 } },
})
  .jpeg()
  .toBuffer();
const sha = createHash('sha256').update(image).digest('hex');

try {
  const stored = await writeFrame(TEST_SESSION, sha, image);
  check(stored.imagePath === `${TEST_SESSION}/${sha}.jpg`, `image path ${stored.imagePath}`);
  check(
    stored.width === 640 && stored.height === 480,
    `size recorded ${stored.width}x${stored.height}`,
  );
  check(stored.bytes === image.length, `byte count recorded (${stored.bytes})`);

  const readBack = await readFrameFile(stored.imagePath);
  check(readBack.equals(image), 'image read back byte-for-byte');

  const thumb = await imageInfo(await readFrameFile(stored.thumbPath));
  check(
    thumb.format === 'jpeg' && thumb.width === THUMB_WIDTH && thumb.height === 240,
    `thumbnail is a ${THUMB_WIDTH}x240 JPEG (got ${thumb.format} ${thumb.width}x${thumb.height})`,
  );

  let escaped = false;
  await readFrameFile('../../etc/passwd').catch(() => (escaped = true));
  check(escaped, 'paths outside FRAMES_DIR are refused');

  await deleteSessionDir(TEST_SESSION);
  check(
    !(await exists(stored.imagePath)) && !(await exists(stored.thumbPath)),
    'session folder deleted',
  );
} catch (error) {
  check(false, `unexpected error: ${error.message}`);
  await deleteSessionDir(TEST_SESSION).catch(() => {});
}

console.log(failed ? 'storage check FAILED' : 'storage check passed');
process.exitCode = failed ? 1 : 0;

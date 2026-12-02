import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { imageInfo, makeThumbnail } from './thumbnail.js';

// P2-T02: frame image files on the `frames` Docker volume.
//
// Layout:  <FRAMES_DIR>/<session id>/<sha256>.jpg         the original upload (or .png)
//          <FRAMES_DIR>/<session id>/<sha256>.thumb.jpg   the 320-px thumbnail
//
// Paths are built ONLY from an integer session id and a 64-char hex hash, never from anything
// the client typed, so a request cannot make us write outside FRAMES_DIR. The database stores
// these paths relative to FRAMES_DIR. Deleting a session = deleting one folder.

const SHA256_HEX = /^[0-9a-f]{64}$/;
const EXTENSION = { jpeg: 'jpg', png: 'png' };

/**
 * @param {string} relativePath a path as stored in the database
 * @returns {string} the absolute path, guaranteed to be inside FRAMES_DIR
 */
function absolute(relativePath) {
  const root = path.resolve(config.FRAMES_DIR);
  const full = path.resolve(root, relativePath);
  if (!full.startsWith(root + path.sep))
    throw new Error(`path escapes FRAMES_DIR: ${relativePath}`);
  return full;
}

/** @param {number} sessionId */
function sessionDir(sessionId) {
  if (!Number.isSafeInteger(sessionId) || sessionId <= 0)
    throw new Error(`bad session id: ${sessionId}`);
  return String(sessionId);
}

/**
 * Write the file in two steps: first to a temporary name, then rename.
 * A rename inside one folder is atomic, so a reader sees either no file or the complete file,
 * never a half-written image (e.g. if the API crashes mid-write).
 * @param {string} relativePath
 * @param {Buffer} data
 */
async function writeAtomic(relativePath, data) {
  const target = absolute(relativePath);
  const temporary = `${target}.tmp-${randomBytes(4).toString('hex')}`;
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(temporary, data);
  await rename(temporary, target);
}

/**
 * @typedef {object} StoredFiles
 * @property {string} imagePath  relative to FRAMES_DIR
 * @property {string} thumbPath  relative to FRAMES_DIR
 * @property {number} width      of the original image, in pixels
 * @property {number} height
 * @property {number} bytes      size of the original file
 */

/**
 * Save a frame and its thumbnail.
 * @param {number} sessionId
 * @param {string} sha256 hex hash of the UPLOADED bytes (also the file name, so the same upload =
 *   the same file). With people in it, `image` is the blurred version (D-094), so its own hash differs.
 * @param {Buffer} image JPEG or PNG bytes to save
 * @returns {Promise<StoredFiles>}
 */
export async function writeFrame(sessionId, sha256, image) {
  if (!SHA256_HEX.test(sha256)) throw new Error('sha256 must be 64 hex characters');
  const { width, height, format } = await imageInfo(image);
  const extension = EXTENSION[format];
  if (!extension) throw new Error(`unsupported image format: ${format}`);

  const dir = sessionDir(sessionId);
  const imagePath = `${dir}/${sha256}.${extension}`;
  const thumbPath = `${dir}/${sha256}.thumb.jpg`;
  await writeAtomic(imagePath, image);
  await writeAtomic(thumbPath, await makeThumbnail(image));
  return { imagePath, thumbPath, width, height, bytes: image.length };
}

/**
 * @param {string} relativePath as stored in the database
 * @returns {Promise<Buffer>}
 */
// `async` so that a refused path becomes a rejected promise, like a missing file, instead of
// a synchronous throw that a caller's `.catch()` would never see.
export async function readFrameFile(relativePath) {
  return readFile(absolute(relativePath));
}

/**
 * Remove specific files (used to undo a write when the database insert fails).
 * Missing files are ignored.
 * @param {string[]} relativePaths
 */
export async function deleteFiles(relativePaths) {
  await Promise.all(relativePaths.map((p) => rm(absolute(p), { force: true })));
}

/**
 * Remove a whole session folder (session delete, delete-all, retention).
 * @param {number} sessionId
 */
export async function deleteSessionDir(sessionId) {
  await rm(absolute(sessionDir(sessionId)), { recursive: true, force: true });
}

/**
 * Remove every file and folder inside FRAMES_DIR ("delete all now", D-034).
 * FRAMES_DIR itself stays: it is the mount point of the Docker volume.
 */
export async function deleteAllFrameFiles() {
  const root = path.resolve(config.FRAMES_DIR);
  const entries = await readdir(root).catch(() => []); // no folder yet = nothing to delete
  await Promise.all(
    entries.map((name) => rm(path.join(root, name), { recursive: true, force: true })),
  );
}

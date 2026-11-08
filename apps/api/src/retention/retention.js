import { config } from '../config.js';
import { deleteFramesOlderThan } from '../db/framesRepo.js';
import { deleteFiles } from '../storage/frameFiles.js';

// P2-T08 retention job (D-024, D-034): "keep only what is needed".
// Frames captured more than RETENTION_MINUTES ago are deleted — database rows first, then files.
// In that order a crash can only leave orphan files (which `make verify` detects), never a row
// that points at a missing file.

/** @type {import('@blindassist/shared').RetentionRun | null} the last finished run, for GET /api/retention */
let lastRun = null;
/** @type {Promise<import('@blindassist/shared').RetentionRun> | null} the run in progress, if any */
let running = null;
/** The limit in use. Starts from .env; the dashboard can change it until the API restarts (D-059). */
let retentionMinutes = config.RETENTION_MINUTES;

async function deleteOldFrames() {
  const at = new Date();
  const { cutoff, files } = await deleteFramesOlderThan(retentionMinutes);
  await deleteFiles(files.flatMap((f) => [f.image_path, f.thumb_path]));
  lastRun = { at: at.toISOString(), cutoff: cutoff.toISOString(), deleted: files.length };
  if (files.length)
    console.log(`retention: deleted ${files.length} frame(s) captured before ${lastRun.cutoff}`);
  return lastRun;
}

/**
 * Run retention once. If a run is already going (timer + "run now" at the same moment),
 * wait for that one instead of starting a second one.
 * @returns {Promise<import('@blindassist/shared').RetentionRun>}
 */
export function runRetention() {
  if (!running) running = deleteOldFrames().finally(() => (running = null));
  return running;
}

export function getLastRun() {
  return lastRun;
}

export function getRetentionMinutes() {
  return retentionMinutes;
}

/**
 * Use a new limit and apply it at once, so frames past it do not wait for the next timer tick.
 * A run already going started with the old limit, so it has to finish before the new run starts.
 * @param {number} minutes  already validated with retentionSettingsSchema
 */
export async function setRetentionMinutes(minutes) {
  retentionMinutes = minutes;
  await running?.catch(() => {}); // its failure belongs to whoever started it
  return runRetention();
}

/** Run now (catches up on frames that expired while the API was down), then on a fixed interval. */
export function startRetentionTimer() {
  const runAndLog = () =>
    runRetention().catch((error) => console.error('retention failed:', error));
  runAndLog();
  setInterval(runAndLog, config.RETENTION_INTERVAL_SECONDS * 1000);
}

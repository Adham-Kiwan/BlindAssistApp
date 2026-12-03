// Where the evaluation pictures are (D-095).
// The real photos show the developer's home, so they stay on the developer's Mac in data/eval-frames/
// (ignored by git). The repository holds drawn placeholders with the same names and the same sign text,
// made by makePlaceholders.js. Everything that needs the pictures uses the real ones when they exist.
import { existsSync } from 'node:fs';

export const REAL_FRAMES_DIR = new URL('../../data/eval-frames/', import.meta.url);
export const PLACEHOLDER_FRAMES_DIR = new URL('../../docs/eval/dataset/frames/', import.meta.url);

export const hasRealFrames = existsSync(new URL('001.jpg', REAL_FRAMES_DIR));
export const FRAMES_DIR = hasRealFrames ? REAL_FRAMES_DIR : PLACEHOLDER_FRAMES_DIR;

import { analyzeResponseSchema } from '@blindassist/shared';
import { config } from '../config.js';
import { HttpError } from '../http/errors.js';

// Talks to the Python vision service (services/vision). Uses Node's built-in fetch and FormData,
// so no HTTP library is needed.

// A kept frame takes up to ~1.2 s (OCR); allow plenty for a busy, CPU-capped container.
const TIMEOUT_MS = 30_000;

/**
 * Send one frame to POST /analyze.
 * @param {Buffer} image JPEG or PNG bytes
 * @param {string} mimeType e.g. "image/jpeg"
 * @param {string[]} recentHashes phash of the session's last kept frames (duplicate check)
 * @returns {Promise<import('@blindassist/shared').AnalyzeResponse>}
 */
export async function analyzeFrame(image, mimeType, recentHashes) {
  const form = new FormData();
  form.append('image', new Blob([image], { type: mimeType }), 'frame');
  form.append('recent_hashes', JSON.stringify(recentHashes));

  let response;
  try {
    response = await fetch(`${config.VISION_URL}/analyze`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new HttpError(502, `vision service unreachable: ${error.message}`);
  }
  if (!response.ok) {
    // 4xx from vision = the image itself is bad (e.g. not decodable): report it to the client.
    const detail = await response.text();
    throw new HttpError(
      response.status < 500 ? 400 : 502,
      `vision /analyze ${response.status}: ${detail}`,
    );
  }
  // Zod check at the boundary: a shape change on the Python side fails here, loudly.
  return analyzeResponseSchema.parse(await response.json());
}

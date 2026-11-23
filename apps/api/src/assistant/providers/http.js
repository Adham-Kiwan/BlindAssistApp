import { config } from '../../config.js';

// The one HTTP call every real provider makes (Gemini, Claude, OpenAI-compatible): POST JSON, get
// JSON back. Plain fetch, no vendor SDK, so every request can be read and explained line by line.

/**
 * An HTTP error from a provider. callWithBackoff.js reads `status` and `retryAfterMs` to decide
 * whether to wait and try again (429 "too many requests", 503 "overloaded") or give up.
 */
export class ProviderHttpError extends Error {
  /**
   * @param {number} status  HTTP status, or 0 for a timeout / network failure
   * @param {string} message
   * @param {number | null} retryAfterMs  from the Retry-After header, when the provider sends one
   */
  constructor(status, message, retryAfterMs = null) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * POST a JSON body and return the parsed JSON reply.
 * @param {string} url
 * @param {Record<string, string>} headers
 * @param {object} body
 * @returns {Promise<any>}
 */
export async function postJson(url, headers, body) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.VLM_TIMEOUT_MS), // a stuck call must not hang the question
    });
  } catch (error) {
    // Timeout, DNS failure, connection refused: no HTTP status at all.
    throw new ProviderHttpError(0, `request failed: ${error.message}`);
  }
  if (!response.ok) {
    // Keep only the start of the error body: enough to debug, never a huge page in the logs.
    const text = (await response.text()).slice(0, 300);
    throw new ProviderHttpError(
      response.status,
      `HTTP ${response.status}: ${text}`,
      retryAfter(response),
    );
  }
  return response.json();
}

/** Retry-After is either seconds ("5") or a date; only the seconds form is used by these APIs. */
function retryAfter(response) {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

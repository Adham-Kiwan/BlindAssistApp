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
   * @param {number | null} retryAfterMs  from the Retry-After header (or Gemini's retryDelay)
   * @param {boolean} daily  true = the provider's DAILY quota is used up (D-064): retrying today is useless
   */
  constructor(status, message, retryAfterMs = null, daily = false) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.daily = daily;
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
    const text = await response.text();
    // Gemini names the quota that was hit in the 429 body, e.g.
    // "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier". "PerDay" = the daily one.
    const daily = response.status === 429 && /PerDay/i.test(text);
    // Only the start of the body goes into the message: enough to debug, never a huge page in the logs.
    throw new ProviderHttpError(
      response.status,
      `HTTP ${response.status}: ${text.slice(0, 300)}`,
      retryAfter(response, text),
      daily,
    );
  }
  return response.json();
}

/**
 * How long the provider asks us to wait. The Retry-After header is either seconds ("5") or a date;
 * only the seconds form is used by these APIs. Gemini sends no header but puts "retryDelay": "33s"
 * in the body instead.
 */
function retryAfter(response, text) {
  const header = Number(response.headers.get('retry-after'));
  if (Number.isFinite(header) && header > 0) return header * 1000;
  const delay = /"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(text);
  return delay ? Number(delay[1]) * 1000 : null;
}

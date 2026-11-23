import { setTimeout as sleep } from 'node:timers/promises';
import { config } from '../../config.js';
import { ProviderHttpError } from './http.js';

// Free-tier protection (P6-T11, D-063). Free AI plans allow only a few requests per minute; going
// over gets HTTP 429 "too many requests". Two simple rules keep the assistant inside the limit:
//
// 1. A window: at most VLM_MAX_RPM calls to one provider start in any 60 seconds, retries
//    included. A call that fits goes out at once. When the window is full, the call waits for the
//    oldest one to leave it, but only if that takes 10 s or less; otherwise it fails at once.
//    Each call writes down its start time before it waits, so two questions at the same moment
//    cannot both take the last place (Node runs this code on one thread).
// 2. Backoff: on 429 or a 5xx error, wait and try again, at most twice: 2 s, then 4 s, or the
//    provider's Retry-After when it is shorter than 10 s. The user is waiting for a spoken
//    answer, so after that, or when the wait would be longer, give up: the assistant then says
//    "the assistant is busy" (askQuestion.js). Timeouts and missing keys are not retried: a
//    second 20-second wait, or the same missing key, would not help. Neither is a used-up DAILY
//    quota (D-064): it cannot come back before tomorrow.

const WINDOW_MS = 60000;
const BACKOFF_MS = [2000, 4000];
const MAX_WAIT_MS = 10000; // the longest pause, for the window or a Retry-After, we accept

/** provider name → start times (ms) of its calls; only the last minute matters */
const callTimes = new Map();

/**
 * Run `call` (one provider request) inside the window, with retries.
 * @template T
 * @param {string} name  provider name; Gemini answers and Gemini transcriptions share one quota
 * @param {() => Promise<T>} call
 * @returns {Promise<T>}
 */
export async function callWithBackoff(name, call) {
  if (name === 'mock') return call(); // no quota to protect
  for (let attempt = 0; ; attempt++) {
    await waitForRoom(name);
    try {
      return await call();
    } catch (error) {
      const retryable =
        error instanceof ProviderHttpError &&
        !error.daily &&
        (error.status === 429 || error.status >= 500);
      if (!retryable || attempt >= BACKOFF_MS.length) throw error;
      const wait = error.retryAfterMs ?? BACKOFF_MS[attempt];
      if (wait > MAX_WAIT_MS) throw error;
      console.warn(`assistant: ${name} answered ${error.status}, retrying in ${wait} ms`);
      await sleep(wait);
    }
  }
}

/** Take a place in this provider's 60-second window, waiting a little if it is full. */
async function waitForRoom(name) {
  const now = Date.now();
  const recent = (callTimes.get(name) ?? []).filter((time) => now - time < WINDOW_MS);
  let start = now;
  if (recent.length >= config.VLM_MAX_RPM) {
    // The window has room again when the call VLM_MAX_RPM places back leaves it.
    start = recent[recent.length - config.VLM_MAX_RPM] + WINDOW_MS;
    if (start - now > MAX_WAIT_MS) {
      callTimes.set(name, recent);
      throw new ProviderHttpError(
        429,
        `local limit: ${config.VLM_MAX_RPM} calls per minute to ${name} reached`,
      );
    }
  }
  recent.push(start); // booked before waiting, so a question arriving meanwhile sees it
  callTimes.set(name, recent);
  if (start > now) await sleep(start - now);
}

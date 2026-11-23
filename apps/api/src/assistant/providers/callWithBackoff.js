import { setTimeout as sleep } from 'node:timers/promises';
import { config } from '../../config.js';
import { ProviderHttpError } from './http.js';

// Free-tier protection (P6-T11). Free AI plans allow only a few requests per minute; going over
// gets HTTP 429 "too many requests". Two simple rules keep the assistant inside the limit:
//
// 1. Spacing: calls to the same provider start at least 60 / VLM_MAX_RPM seconds apart. Each call
//    books the next free time slot, so two questions at once are spaced too (Node runs this code
//    on one thread, so two calls cannot book the same slot).
// 2. Backoff: on 429 or a 5xx error, wait and try again, at most twice: 2 s, then 4 s, or the
//    provider's Retry-After when it is shorter than 10 s. The user is waiting for a spoken
//    answer, so after that, or when the wait would be longer, give up: the assistant then says
//    "the assistant is busy" (askQuestion.js). Timeouts and missing keys are not retried: a
//    second 20-second wait, or the same missing key, would not help.

const BACKOFF_MS = [2000, 4000];
const MAX_WAIT_MS = 10000; // the longest pause, for a slot or a Retry-After, we accept

/** provider name → the time (ms) the next call may start */
const nextSlot = new Map();

/**
 * Run `call` (one provider request) with spacing and retries.
 * @template T
 * @param {string} name  provider name; Gemini answers and Gemini transcriptions share one quota
 * @param {() => Promise<T>} call
 * @returns {Promise<T>}
 */
export async function callWithBackoff(name, call) {
  if (name === 'mock') return call(); // no quota to protect
  for (let attempt = 0; ; attempt++) {
    await waitForSlot(name);
    try {
      return await call();
    } catch (error) {
      const retryable =
        error instanceof ProviderHttpError && (error.status === 429 || error.status >= 500);
      if (!retryable || attempt >= BACKOFF_MS.length) throw error;
      const wait = error.retryAfterMs ?? BACKOFF_MS[attempt];
      if (wait > MAX_WAIT_MS) throw error;
      console.warn(`assistant: ${name} answered ${error.status}, retrying in ${wait} ms`);
      await sleep(wait);
    }
  }
}

/** Book the next free slot for this provider and wait until it comes. */
async function waitForSlot(name) {
  const gapMs = 60000 / config.VLM_MAX_RPM;
  const now = Date.now();
  const slot = Math.max(now, nextSlot.get(name) ?? 0);
  if (slot - now > MAX_WAIT_MS) {
    // Too many questions queued already: fail fast instead of a long silence.
    throw new ProviderHttpError(
      429,
      `local limit: more than ${config.VLM_MAX_RPM} calls per minute to ${name}`,
    );
  }
  nextSlot.set(name, slot + gapMs);
  if (slot > now) await sleep(slot - now);
}

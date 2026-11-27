import { performance } from 'node:perf_hooks';
import { readFrameFile } from '../storage/frameFiles.js';
import { getStreamStatus } from '../stream/sampler.js';
import { TEMPLATES, applyGuardrails } from './guardrails.js';
import { classifyIntent } from './intent.js';
import { frameLabel, parseAnswer, systemPrompt } from './prompt.js';
import { ProviderHttpError } from './providers/http.js';
import { callWithBackoff } from './providers/callWithBackoff.js';
import { currentProvider } from './providers/index.js';
import { retrieveEvidence } from './retrieve.js';
import { parseTimeWindow } from './timeWindow.js';

// One question, start to finish (P6-T09). Each step lives in its own file; this one only runs them
// in order and times them:
//
//   parse     time phrase (timeWindow.js) + live/memory (intent.js)
//   retrieve  pick evidence frames, or decide it is too weak (retrieve.js)
//   vlm       ONE call to the AI provider (providers/), skipped when evidence is weak
//   guard     parse the JSON and apply the product rules (prompt.js, guardrails.js)

/**
 * @param {{
 *   question: string,
 *   lang: 'en' | 'fr',
 *   sessionId?: number,     // replay on a chosen session (scripts); default: the live one
 *   at?: string,            // replay at a chosen time (scripts); default: now
 * }} input
 * @returns {Promise<{
 *   question: string, lang: 'en' | 'fr', session_id: number | null,
 *   answer: string, confidence: number | null, evidence_frame_ids: number[],
 *   intent: 'live' | 'memory', guard: string, provider: string,
 *   latency_ms: { parse: number, retrieve: number, vlm: number, guard: number, total: number },
 * }>}
 */
export async function askQuestion({ question, lang, sessionId, at }) {
  const started = performance.now();
  const now = at ? new Date(at) : new Date();
  const lap = stopwatch();

  // --- parse ---
  const timeWindow = parseTimeWindow(question, lang, now);
  const { intent } = classifyIntent(question, lang, timeWindow);
  const parseMs = lap();

  // --- retrieve ---
  // A live question looks at the session that is streaming; a memory question searches every
  // session unless the caller chose one.
  const stream = getStreamStatus();
  const liveSession = stream.state === 'live' ? stream.session_id : null;
  const session = sessionId ?? (intent === 'live' ? liveSession : null);
  const retrieval = await retrieveEvidence({
    intent,
    question: timeWindow?.rest ?? question,
    timeWindow,
    sessionId: session,
    now,
  });
  const frames = retrieval.weak ? [] : await loadFrames(retrieval.frames, now);
  const retrieveMs = lap();

  const base = { question, lang, session_id: session, intent };
  const finish = (result, vlmMs, guardMs) => ({
    ...base,
    ...result,
    latency_ms: {
      parse: parseMs,
      retrieve: retrieveMs,
      vlm: vlmMs,
      guard: guardMs,
      total: round(performance.now() - started),
    },
  });

  // Weak evidence: answer "I'm not sure" without calling the AI (saves the free-tier quota and
  // gives the model no chance to invent an answer).
  if (frames.length === 0) {
    const template = !session && intent === 'live' ? TEMPLATES.noCamera : TEMPLATES.notSure;
    return finish(
      {
        answer: template[lang],
        confidence: null,
        evidence_frame_ids: [],
        guard: 'abstained',
        provider: 'none',
      },
      0,
      0,
    );
  }

  // --- vlm: exactly one call ---
  const provider = currentProvider();
  let raw;
  try {
    // Spacing and retries for free-tier limits (P6-T11); still one question = one answer request.
    raw = await callWithBackoff(provider.name, () =>
      provider.answer({ system: systemPrompt(lang), question, lang, frames }),
    );
  } catch (error) {
    if (!(error instanceof ProviderHttpError)) throw error; // a bug, not a provider problem: 500
    console.error(`assistant: ${provider.name} failed (${error.message})`);
    // A used-up daily quota gets its own sentence and reason (D-064): "try again in a moment" would
    // be false until tomorrow.
    return finish(
      {
        answer: (error.daily ? TEMPLATES.dailyLimit : TEMPLATES.busy)[lang],
        confidence: null,
        evidence_frame_ids: [],
        guard: error.daily ? 'daily_limit' : 'provider_busy',
        provider: provider.name,
      },
      lap(),
      0,
    );
  }
  const vlmMs = lap();

  // --- guard ---
  const checked = applyGuardrails({
    parsed: parseAnswer(raw),
    lang,
    suppliedIds: frames.map((f) => f.id),
  });
  // When a guardrail replaced the model's words, keep them in the server log (text only, never
  // spoken or stored): it shows what was blocked, for tuning the prompt and for Phase 9.
  if (checked.guard === 'banned_phrase' || checked.guard === 'low_confidence') {
    console.log(`assistant: guard ${checked.guard} replaced: ${String(raw).slice(0, 300)}`);
  }
  return finish({ ...checked, provider: provider.name }, vlmMs, lap());
}

/**
 * Read the JPEGs of the chosen frames and label them for the model. A file deleted by retention
 * between the search and now is skipped, not an error.
 */
async function loadFrames(rows, now) {
  const loaded = await Promise.all(
    rows.map(async (row) => {
      try {
        const jpeg = await readFrameFile(row.image_path);
        return {
          id: Number(row.id), // pg returns bigint as a string
          label: frameLabel(row, now),
          jpegBase64: jpeg.toString('base64'),
          ocr_text: row.ocr_text ?? '',
          objects: row.objects ?? [],
        };
      } catch {
        return null;
      }
    }),
  );
  return loaded.filter(Boolean);
}

/** Returns a function that gives the ms since the previous call (one lap per stage). */
function stopwatch() {
  let last = performance.now();
  return () => {
    const nowMs = performance.now();
    const ms = round(nowMs - last);
    last = nowMs;
    return ms;
  };
}

function round(ms) {
  return Math.round(ms * 10) / 10;
}

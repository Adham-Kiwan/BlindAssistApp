// A hands-free session (D-069). A helper taps Start; from then on the phone loops by itself until
// the helper long-presses Stop:
//
//   off ──Start──▶ speaking "Ready…" ──▶ waiting (listening for "Assistant …")
//                                          │ heard "Assistant, <question>"
//                                          ▼
//                                       thinking ──answer──▶ speaking ──done──▶ waiting
//
// - A sentence without the wake word is ignored; a bare "Assistant" gets the listen beep and the next
//   sentence is the question (wakeWord.js).
// - The phone never listens while it speaks, so it cannot hear its own voice.
// - Alerts from the Mac (P7-T09) and the spoken hint (a short tap) are queued: while waiting the
//   listening is cancelled so they are said at once; while thinking or speaking they wait their turn.
// - Silence and recognizer hiccups just restart the listening; only problems the helper must fix
//   (microphone refused, dictation language missing) end the session with a spoken reason.
//
// The screen only draws `phase` and `last`; everything that happens lives here.
import { useEffect, useRef, useState } from 'react';

import { connectAlerts } from './alerts';
import { AskError, createAskClient } from './askClient';
import { cue } from './cues';
import { cancelListening, listenOnce } from './listen';
import { speak, stopSpeaking } from './speak';
import { spokenMessage } from './spokenMessages';
import { matchWakeWord } from './wakeWord';

// Listening errors only the helper can fix: the session ends and says why.
const FATAL_LISTEN_ERRORS = ['mic_denied', 'language_missing'];
// A recognizer that fails this many times in a row is not going to recover by itself.
const MAX_LISTEN_FAILURES = 3;
// Between two listening rounds iOS needs a moment to close the previous recognition; starting
// again at once made it fail instantly (P7 by-ear test).
const BETWEEN_ROUNDS_MS = 500;
const INSTANT_ROUND_MS = 800;
const MAX_INSTANT_ROUNDS = 3;
const RESET_PAUSE_MS = 2000;
// Start: wait at most this long for the server's first frame before saying "Ready".
const CAMERA_WAIT_MS = 25000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @typedef {'off' | 'waiting' | 'thinking' | 'speaking'} Phase
 * @typedef {{ question: string, answer: string, guard?: string, evidenceUrl?: string | null,
 *             isError: boolean }} LastExchange
 * @typedef {{ text: string, cueName: 'alert' | null }} QueuedSpeech
 */

/**
 * @param {{ settings: import('./settings').Settings, lang: 'en' | 'fr',
 *           streaming: { start: () => void, stop: () => void } }} options
 */
export function useAssistant({ settings, lang, streaming }) {
  const [phase, setPhase] = useState(/** @type {Phase} */ ('off'));
  const [last, setLast] = useState(/** @type {LastExchange | null} */ (null));
  // The phase as a ref too: async steps read it after awaits, when the state value is stale.
  const phaseRef = useRef(/** @type {Phase} */ ('off'));
  // Number of the running session, 0 = none. Stop moves it to 0, so a loop still inside an await
  // sees it is no longer current and ends quietly (same idea as the publisher's try numbers).
  const sessionRef = useRef(0);
  const queuedRef = useRef(/** @type {QueuedSpeech | null} */ (null));
  // The alert listener lives as long as the screen; it reads the current values through refs.
  const langRef = useRef(lang);
  langRef.current = lang;

  function enter(next) {
    phaseRef.current = next;
    setPhase(next);
  }

  /**
   * Say something between questions (an alert, the hint). Only the newest waiting one is kept.
   * @param {QueuedSpeech} speech
   */
  function queueSpeech(speech) {
    if (sessionRef.current === 0) return; // no session: the helper has the phone
    queuedRef.current = speech;
    // Waiting = only listening for the wake word: stop that now so it is said at once.
    if (phaseRef.current === 'waiting') cancelListening();
  }

  // Connect to the alerts once per Mac address (P7-T09).
  useEffect(() => {
    const client = createAskClient(settings.address);
    const connection = connectAlerts({
      url: client.socketUrl(),
      onAlert: (alert) =>
        queueSpeech({
          text: langRef.current === 'fr' ? alert.message_fr : alert.message_en,
          cueName: 'alert',
        }),
    });
    return () => connection.close();
    // queueSpeech only reads refs, so the first render's copy stays correct.
  }, [settings.address]);

  // Leaving the screen ends the session (the camera is stopped by useStreaming itself).
  useEffect(
    () => () => {
      sessionRef.current = 0;
      cancelListening();
      stopSpeaking();
    },
    [],
  );

  /**
   * Wait until the server has stored a first frame from this session's camera. Asking the server,
   * not the phone: the phone says "live" as soon as WebRTC connects, but the server's sampler can
   * need up to 10 s more to notice the stream (D-042). Gives up after CAMERA_WAIT_MS: listening
   * starts anyway, and a live question then gets the server's "camera is not sending images".
   */
  async function waitForCamera(session) {
    const client = createAskClient(settings.address);
    const startedAt = new Date();
    const deadline = Date.now() + CAMERA_WAIT_MS;
    while (Date.now() < deadline && sessionRef.current === session) {
      if (await client.hasFrameSince(startedAt)) return;
      await sleep(500);
    }
  }

  /**
   * Send one question and speak the answer (or the reason there is none).
   * @param {number} heardAt  Date.now() when the recognizer gave the final text (P9-T05 timing)
   */
  async function ask(session, question, heardAt) {
    const client = createAskClient(settings.address);
    enter('thinking');
    cue('sent');
    let reply;
    try {
      reply = await client.askText(question, langRef.current);
    } catch (error) {
      if (sessionRef.current !== session) return;
      const message = spokenMessage(
        error instanceof AskError ? error.kind : 'server',
        langRef.current,
      );
      setLast({ question, answer: message, isError: true });
      enter('speaking');
      await cue('error');
      await speak(message, langRef.current);
      return;
    }
    if (sessionRef.current !== session) return;
    setLast({
      question: reply.question,
      answer: reply.answer,
      guard: reply.guard,
      // The first cited frame is the one shown; the API only cites frames it really sent.
      evidenceUrl: reply.evidence_frame_ids.length
        ? client.thumbUrl(reply.evidence_frame_ids[0])
        : null,
      isError: false,
    });
    enter('speaking');
    // Phone timing for the evaluation (P9-T05, D-080): final transcript → reply → voice starts.
    const repliedAt = Date.now();
    await speak(reply.answer, langRef.current, () => {
      client.postTiming(reply.id, {
        to_reply_ms: repliedAt - heardAt,
        to_speech_ms: Date.now() - heardAt,
      });
    });
  }

  /** The session loop: listen → (wake word?) → ask → speak → listen … until Stop. */
  async function run(session) {
    const current = () => sessionRef.current === session;
    let failures = 0;
    let instantRounds = 0; // listening rounds in a row that ended almost at once
    let wakeWordOnly = false; // the last sentence was just "Assistant": this one is the question
    while (current()) {
      // One round = listen once, maybe ask. A surprise error in a native module must not kill the
      // loop silently (P7 by-ear test: the session hung on "Listening"): catch it, wait, go on.
      try {
        const queued = queuedRef.current;
        if (queued) {
          queuedRef.current = null;
          enter('speaking');
          if (queued.cueName) await cue(queued.cueName);
          await speak(queued.text, langRef.current);
          continue;
        }

        await sleep(BETWEEN_ROUNDS_MS);
        if (!current()) break;
        enter('waiting');
        const listenStartedAt = Date.now();
        // After a bare "Assistant", beep once the microphone is really recording: "speak now".
        const heard = await listenOnce(
          langRef.current,
          wakeWordOnly ? () => cue('listen') : undefined,
        );
        const heardAt = Date.now(); // the recognizer has just given its final text (P9-T05)
        if (!current()) break;

        // A round that ends almost at once did not really listen (P7 by-ear test: after a sentence
        // without the wake word, every new round failed instantly, over 100 times). Count those;
        // after a few in a row, reset the recognizer and give iOS a moment before trying again.
        if (Date.now() - listenStartedAt < INSTANT_ROUND_MS) {
          instantRounds += 1;
          if (instantRounds >= MAX_INSTANT_ROUNDS) {
            console.warn('recognizer keeps stopping at once: resetting it');
            cancelListening();
            instantRounds = 0;
            await sleep(RESET_PAUSE_MS);
          }
        } else {
          instantRounds = 0;
        }

        if ('error' in heard) {
          if (FATAL_LISTEN_ERRORS.includes(heard.error)) return endSession(heard.error);
          if (heard.error === 'stt_failed') {
            failures += 1;
            if (failures >= MAX_LISTEN_FAILURES) return endSession('stt_failed');
            await sleep(1000); // do not spin on a broken recognizer
          }
          // no_speech, aborted (an alert or the hint), interrupted: just listen again.
          continue;
        }
        failures = 0;

        let question;
        if (wakeWordOnly) {
          question = heard.text;
          wakeWordOnly = false;
        } else {
          const match = matchWakeWord(heard.text);
          if (!match) continue; // not for us: a conversation nearby
          if (!match.question) {
            // Answer the call, so the user waits instead of talking into the restart gap (P7
            // by-ear test: "Is there a book?" arrived as "A book" after a bare "Assistant").
            enter('speaking');
            await speak(spokenMessage('yes', langRef.current), langRef.current);
            wakeWordOnly = true;
            continue;
          }
          question = match.question;
        }
        await ask(session, question, heardAt);
      } catch (error) {
        console.warn(`session round failed: ${error.message}`);
        failures += 1;
        if (failures >= MAX_LISTEN_FAILURES) return endSession('stt_failed');
        await sleep(1000);
      }
    }
  }

  /**
   * End the session. With a reason (a listening problem), it is shown and spoken after the error
   * cue; without one (the helper's Stop) the app says "Stopped".
   * @param {string} [reason]
   */
  async function endSession(reason) {
    sessionRef.current = 0;
    queuedRef.current = null;
    cancelListening();
    await stopSpeaking();
    streaming.stop();
    enter('off');
    const text = spokenMessage(reason ?? 'stopped', langRef.current);
    if (reason) {
      setLast({ question: '', answer: text, isError: true });
      await cue('error');
    }
    speak(text, langRef.current);
  }

  return {
    phase,
    last,
    running: phase !== 'off',

    /** The helper's Start: camera and listening together. */
    async start() {
      if (sessionRef.current !== 0) return;
      const session = Date.now();
      sessionRef.current = session;
      streaming.start();
      // Say "Ready" only once the camera sends pictures: a question asked earlier would find no
      // frame and get "the camera is not sending images" (P7 by-ear test).
      enter('thinking');
      await waitForCamera(session);
      if (sessionRef.current !== session) return;
      enter('speaking');
      await speak(spokenMessage('ready', langRef.current), langRef.current);
      run(session);
    },

    /** The helper's long-press Stop. */
    stop() {
      if (sessionRef.current !== 0) endSession();
    },

    /** A short tap during a session: say how to use it (blind users tap to find out). */
    hint() {
      queueSpeech({ text: spokenMessage('hint', langRef.current), cueName: null });
    },
  };
}

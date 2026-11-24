// What one tap on the Talk button does (P7-T01, D-066). A small state machine:
//
//   idle ──tap──▶ listening ──question heard──▶ thinking ──answer──▶ speaking ──done──▶ idle
//                    │ tap = finish early            (taps ignored)       │ tap = stop speech
//                    ▼                                                    ▼       and listen again
//              nothing heard / error ──▶ speaking (error)               listening
//
// Alerts from the Mac (P7-T09) are spoken from idle or speaking; while the user is asking
// (listening / thinking) the newest one waits and is spoken when the phone is idle again.
// The screen only draws `phase` and `last`; everything that happens lives here.
import { useEffect, useRef, useState } from 'react';

import { connectAlerts } from './alerts';
import { AskError, createAskClient } from './askClient';
import { cue } from './cues';
import { errorMessage } from './errorMessages';
import { finishListening, listenOnce } from './listen';
import { speak, stopSpeaking } from './speak';
import { deleteRecording, useFallbackRecorder } from './useFallbackRecorder';

/**
 * @typedef {'idle' | 'listening' | 'thinking' | 'speaking'} Phase
 * @typedef {{ question: string, answer: string, guard?: string, evidenceUrl?: string | null,
 *             isError: boolean }} LastExchange
 */

/**
 * @param {{ settings: import('./settings').Settings, lang: 'en' | 'fr', ensureStreaming: () => void }} options
 */
export function useAssistant({ settings, lang, ensureStreaming }) {
  const [phase, setPhase] = useState(/** @type {Phase} */ ('idle'));
  const [last, setLast] = useState(/** @type {LastExchange | null} */ (null));
  // The phase as a ref too: async steps read it after awaits, when the state value is stale.
  const phaseRef = useRef(/** @type {Phase} */ ('idle'));
  // While listening: is it the phone's speech-to-text or the recording fallback? A second tap has
  // to stop the right one.
  const listenModeRef = useRef(/** @type {'stt' | 'record'} */ ('stt'));
  // Every sentence gets a number. When it ends, it only returns the screen to idle if no newer
  // sentence (or tap) has taken over in the meantime.
  const sentenceRef = useRef(0);
  const pendingAlertRef = useRef(/** @type {import('./alerts').Alert | null} */ (null));
  // The alert listener lives as long as the screen; it reads the current language through a ref.
  const langRef = useRef(lang);
  langRef.current = lang;
  const recorder = useFallbackRecorder();

  function enter(next) {
    phaseRef.current = next;
    setPhase(next);
    if (next === 'idle' && pendingAlertRef.current) {
      const alert = pendingAlertRef.current;
      pendingAlertRef.current = null;
      setTimeout(() => sayAlert(alert), 0); // after this render, not inside it
    }
  }

  /**
   * Speak one sentence in the 'speaking' phase (with a cue before it), then go idle — unless a tap
   * or a newer sentence took over meanwhile.
   * @param {string} text  @param {'error' | 'alert' | null} cueName
   */
  async function sayThenIdle(text, cueName) {
    const mine = ++sentenceRef.current;
    enter('speaking');
    if (cueName) await cue(cueName);
    if (sentenceRef.current === mine) await speak(text, langRef.current);
    if (sentenceRef.current === mine && phaseRef.current === 'speaking') enter('idle');
  }

  /** A warning from the Mac: never spoken over the user's own question. */
  function sayAlert(alert) {
    if (phaseRef.current === 'listening' || phaseRef.current === 'thinking') {
      pendingAlertRef.current = alert; // only the newest waiting alert matters
      return;
    }
    sayThenIdle(langRef.current === 'fr' ? alert.message_fr : alert.message_en, 'alert');
  }

  // Connect to the alerts once per Mac address (P7-T09).
  useEffect(() => {
    const client = createAskClient(settings.address);
    const connection = connectAlerts({ url: client.socketUrl(), onAlert: sayAlert });
    return () => connection.close();
    // sayAlert only reads refs, so the first render's copy stays correct.
  }, [settings.address]);

  /**
   * A question that got no answer (P7-T08): the reason is shown AND spoken after the error cue.
   * While it speaks, a tap interrupts it like any answer.
   */
  function fail(kind, question = '') {
    if (kind === 'aborted') return enter('idle'); // we cancelled it ourselves: nothing to say
    const message = errorMessage(kind, lang);
    setLast({ question, answer: message, isError: true });
    return sayThenIdle(message, 'error');
  }

  /**
   * Hear the question. On-device speech-to-text first; if this language cannot be recognised on
   * the phone, record it instead and let the server transcribe it (D-066, D-067).
   * @returns {Promise<{ text: string } | { audioUri: string } | { error: string }>}
   */
  async function hear() {
    listenModeRef.current = 'stt';
    await cue('listen'); // wait for the beep to end, or the microphone would hear it
    const heard = await listenOnce(lang);
    if (!('error' in heard) || heard.error !== 'language_missing') return heard;
    listenModeRef.current = 'record';
    // Say why there is a second beep, so the user knows to ask again (D-066).
    await speak(errorMessage('language_missing', lang), lang);
    await cue('listen');
    const audioUri = await recorder.record();
    return audioUri ? { audioUri } : { error: 'no_speech' };
  }

  async function ask() {
    const client = createAskClient(settings.address);
    enter('listening');
    const heard = await hear();
    if ('error' in heard) return fail(heard.error);

    enter('thinking');
    cue('sent');
    const question = 'text' in heard ? heard.text : '';
    let reply;
    try {
      reply =
        'text' in heard
          ? await client.askText(heard.text, lang)
          : await client.askAudio(heard.audioUri, lang);
    } catch (error) {
      return fail(error instanceof AskError ? error.kind : 'server', question);
    } finally {
      if ('audioUri' in heard) deleteRecording(heard.audioUri); // audio is never kept
    }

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
    return sayThenIdle(reply.answer, null);
  }

  function onTalkPress() {
    // Live questions need fresh frames, so the first tap also starts the camera (D-066).
    ensureStreaming();
    switch (phaseRef.current) {
      case 'listening': // second tap: the question is complete
        if (listenModeRef.current === 'stt') finishListening();
        else recorder.finish();
        return;
      case 'thinking': // the answer is on its way
        return;
      case 'speaking': // interrupt the answer and listen to a new question
        sentenceRef.current += 1; // the sentence being cut must not set the screen to idle
        stopSpeaking().then(ask);
        return;
      default:
        ask();
    }
  }

  return { phase, last, onTalkPress };
}

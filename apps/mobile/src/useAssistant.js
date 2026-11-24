// What one tap on the Talk button does (P7-T01, D-066). A small state machine:
//
//   idle ──tap──▶ listening ──question heard──▶ thinking ──answer──▶ speaking ──done──▶ idle
//                    │ tap = finish early            (taps ignored)       │ tap = stop speech
//                    ▼                                                    ▼       and listen again
//              nothing heard / error ──▶ idle (error spoken)            listening
//
// The screen only draws `phase` and `last`; everything that happens lives here.
import { useRef, useState } from 'react';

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
  const recorder = useFallbackRecorder();

  function enter(next) {
    phaseRef.current = next;
    setPhase(next);
  }

  /**
   * A question that got no answer (P7-T08): error cue, then the reason is shown AND spoken, then
   * back to idle. While it speaks, a tap interrupts it like any answer.
   */
  async function fail(kind, question = '') {
    if (kind === 'aborted') return enter('idle'); // we cancelled it ourselves: nothing to say
    const message = errorMessage(kind, lang);
    setLast({ question, answer: message, isError: true });
    enter('speaking');
    await cue('error');
    if (phaseRef.current === 'speaking') await speak(message, lang);
    if (phaseRef.current === 'speaking') enter('idle');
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
    enter('speaking');
    await speak(reply.answer, reply.lang);
    // A tap during the answer has already moved on to 'listening'; only finish if nothing did.
    if (phaseRef.current === 'speaking') enter('idle');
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
        stopSpeaking().then(ask);
        return;
      default:
        ask();
    }
  }

  return { phase, last, onTalkPress };
}

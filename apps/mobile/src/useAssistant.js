// What one tap on the Talk button does (P7-T01, D-066). A small state machine:
//
//   idle ──tap──▶ listening ──question heard──▶ thinking ──answer──▶ speaking ──done──▶ idle
//                    │ tap = finish early            (taps ignored)       │ tap = stop speech
//                    ▼                                                    ▼       and listen again
//              nothing heard / error ──▶ idle (error spoken)            listening
//
// The screen only draws `phase` and `last`; everything that happens lives here.
import { useRef, useState } from 'react';

import { createAskClient } from './askClient';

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

  function enter(next) {
    phaseRef.current = next;
    setPhase(next);
  }

  async function ask() {
    const client = createAskClient(settings.address);
    // Speech-to-text comes in P7-T02; until then the button only proves the screen and streaming.
    enter('listening');
    void client;
    void lang;
    setLast(null);
    enter('idle');
  }

  function onTalkPress() {
    // Live questions need fresh frames, so the first tap also starts the camera (D-066).
    ensureStreaming();
    if (phaseRef.current === 'thinking') return; // the answer is on its way
    ask();
  }

  return { phase, last, onTalkPress };
}

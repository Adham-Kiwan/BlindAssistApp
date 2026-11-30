// Speaks answers and messages aloud with the iPhone's own voices (P7-T04, D-008: expo-speech).
// Only one thing is spoken at a time: every new sentence, and every new tap on Talk, stops the
// sentence before it.
import * as Speech from 'expo-speech';

const VOICE_LANGUAGE = { en: 'en-US', fr: 'fr-FR' };
const START_UP_MS = 1500; // iOS needs a moment before isSpeakingAsync() says true
const POLL_MS = 500;
const MAX_SENTENCE_MS = 60000; // never more than this, whatever the length

/**
 * Say a sentence. Resolves when it is finished, stopped or failed, so the caller can go on; it
 * never rejects (a voice problem must not leave the screen stuck on "Speaking").
 * @param {string} text  @param {'en' | 'fr'} lang
 * @param {() => void} [onStart]  called when the voice really starts (P9-T05 phone timing)
 * @returns {Promise<void>}
 */
export async function speak(text, lang, onStart) {
  await Speech.stop();
  return new Promise((resolve) => {
    let finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      clearInterval(poll);
      clearTimeout(cap);
      resolve();
    }
    Speech.speak(text, {
      language: VOICE_LANGUAGE[lang],
      rate: 1.0, // the normal speed; VoiceOver users can still change their system voice speed
      // Speech gets its own iOS audio session instead of sharing the app's with the microphone.
      // Sharing it, iOS often never reported the end of an answer (P7 by-ear test).
      useApplicationAudioSession: false,
      onStart,
      onDone: finish,
      onStopped: finish,
      onError: finish,
    });
    // Safety net: iOS sometimes never reports the end of a sentence (seen in the P7 by-ear test,
    // after listening had changed the audio setup), which left the session stuck on "speaking"
    // forever. So also ask twice a second whether it is still talking (after a short start-up).
    const startedAt = Date.now();
    const poll = setInterval(async () => {
      if (Date.now() - startedAt < START_UP_MS) return;
      if (!(await Speech.isSpeakingAsync())) finish();
    }, POLL_MS);
    // Last resort, from the text's length: about 12 characters per second, plus a margin.
    const cap = setTimeout(finish, Math.min(MAX_SENTENCE_MS, 3000 + text.length * 85));
  });
}

/** Stop speaking now (a new tap on Talk, or the screen closing). */
export function stopSpeaking() {
  return Speech.stop();
}

// Speaks answers and messages aloud with the iPhone's own voices (P7-T04, D-008: expo-speech).
// Only one thing is spoken at a time: every new sentence, and every new tap on Talk, stops the
// sentence before it.
import * as Speech from 'expo-speech';

const VOICE_LANGUAGE = { en: 'en-US', fr: 'fr-FR' };

/**
 * Say a sentence. Resolves when it is finished, stopped or failed, so the caller can go back to
 * idle; it never rejects (a voice problem must not leave the screen stuck on "Speaking").
 * @param {string} text  @param {'en' | 'fr'} lang
 * @returns {Promise<void>}
 */
export async function speak(text, lang) {
  await Speech.stop();
  return new Promise((resolve) => {
    Speech.speak(text, {
      language: VOICE_LANGUAGE[lang],
      rate: 1.0, // the normal speed; VoiceOver users can still change their system voice speed
      onDone: resolve,
      onStopped: resolve,
      onError: () => resolve(),
    });
  });
}

/** Stop speaking now (a new tap on Talk, or the screen closing). */
export function stopSpeaking() {
  return Speech.stop();
}

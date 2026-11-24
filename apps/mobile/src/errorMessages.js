// What the app says out loud when a question gets no answer (P7-T08). A blind user cannot see an
// error on screen, so every failure has a short spoken sentence in English and French that says
// what happened and, when possible, what to do. No RN import: the Phase 7 smoke check reads this
// table in Node to compare the two languages and look for forbidden words.
//
// Not here on purpose: "I'm not sure", "try again tomorrow" (daily limit) and the other guard
// answers. The server sends those as normal answers (guardrails.js), so they are spoken as they are.

export const ERROR_MESSAGES = {
  // askClient.js
  offline: {
    en: 'No connection to the computer. Check the Wi-Fi, then try again.',
    fr: 'Pas de connexion avec l’ordinateur. Vérifiez le Wi-Fi, puis réessayez.',
  },
  timeout: {
    en: 'The computer did not answer in time. Please try again.',
    fr: 'L’ordinateur n’a pas répondu à temps. Réessayez.',
  },
  busy: {
    en: 'The assistant is busy. Wait a moment, then try again.',
    fr: 'L’assistant est occupé. Attendez un instant, puis réessayez.',
  },
  server: {
    en: 'Something went wrong on the computer. Please try again.',
    fr: 'Un problème est survenu sur l’ordinateur. Réessayez.',
  },
  not_understood: {
    en: 'I did not understand the question. Please ask again.',
    fr: 'Je n’ai pas compris la question. Reposez-la.',
  },
  no_audio_fallback: {
    en: 'This phone cannot recognise speech in this language, and the computer cannot do it either.',
    fr: 'Ce téléphone ne reconnaît pas la parole dans cette langue, et l’ordinateur non plus.',
  },
  // listen.js / useFallbackRecorder.js
  no_speech: {
    en: 'I did not hear a question. Tap and speak after the beep.',
    fr: 'Je n’ai pas entendu de question. Touchez et parlez après le bip.',
  },
  mic_denied: {
    en: 'The microphone is not allowed. Turn it on in the iPhone Settings app, under BlindAssist.',
    fr: 'Le micro n’est pas autorisé. Activez-le dans l’app Réglages de l’iPhone, sous BlindAssist.',
  },
  interrupted: {
    en: 'Listening was interrupted. Tap to ask again.',
    fr: 'L’écoute a été interrompue. Touchez pour reposer la question.',
  },
  stt_failed: {
    en: 'Speech recognition failed. Tap to try again.',
    fr: 'La reconnaissance vocale a échoué. Touchez pour réessayer.',
  },
  // Not an error: said before the recording fallback starts (D-066).
  language_missing: {
    en: 'English dictation is not on this phone. Ask after the beep; the recording goes to the computer.',
    fr: 'La dictée en français n’est pas sur ce téléphone. Parlez après le bip ; l’enregistrement part vers l’ordinateur.',
  },
};

/**
 * The sentence for an error kind, in the user's language. An unknown kind falls back to the
 * general "something went wrong", so the user always hears something.
 * @param {string} kind  @param {'en' | 'fr'} lang
 */
export function errorMessage(kind, lang) {
  return (ERROR_MESSAGES[kind] ?? ERROR_MESSAGES.server)[lang];
}

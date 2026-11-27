// Everything the app itself says out loud, in English and French (P7-T08, D-069): the session's
// notices (ready, stopped, the hint) and the errors. A blind user cannot see the screen, so every
// state and every failure has a short sentence that says what happened and, when possible, what to
// do. No RN import: the Phase 7 smoke check reads this table in Node to compare the two languages
// and look for forbidden words.
//
// Not here on purpose: "I'm not sure", "try again tomorrow" (daily limit) and the other guard
// answers. The server sends those as normal answers (guardrails.js), so they are spoken as they are.

export const SPOKEN_MESSAGES = {
  // Session notices (useAssistant.js)
  ready: {
    en: 'Ready. Say Assistant, then your question.',
    fr: 'Prêt. Dites Assistant, puis votre question.',
  },
  hint: {
    en: 'Listening. Say Assistant, then your question.',
    fr: 'J’écoute. Dites Assistant, puis votre question.',
  },
  // After a bare "Assistant": "go on", spoken so the user waits for the beep that follows.
  yes: {
    en: 'Yes?',
    fr: 'Oui ?',
  },
  stopped: {
    en: 'Stopped.',
    fr: 'Arrêté.',
  },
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
  // listen.js — these stop the listening until the helper fixes them and starts again.
  mic_denied: {
    en: 'The microphone is not allowed. Turn it on in the iPhone Settings app, under BlindAssist, then start again.',
    fr: 'Le micro n’est pas autorisé. Activez-le dans l’app Réglages de l’iPhone, sous BlindAssist, puis recommencez.',
  },
  language_missing: {
    en: 'English dictation is not on this phone. Add the English keyboard in the iPhone Settings, then start again.',
    fr: 'La dictée en français n’est pas sur ce téléphone. Ajoutez le clavier français dans les Réglages de l’iPhone, puis recommencez.',
  },
  stt_failed: {
    en: 'Speech recognition keeps failing. Listening has stopped.',
    fr: 'La reconnaissance vocale échoue sans arrêt. L’écoute est arrêtée.',
  },
};

/**
 * The sentence for a message kind, in the user's language. An unknown kind falls back to the
 * general "something went wrong", so the user always hears something.
 * @param {string} kind  @param {'en' | 'fr'} lang
 */
export function spokenMessage(kind, lang) {
  return (SPOKEN_MESSAGES[kind] ?? SPOKEN_MESSAGES.server)[lang];
}

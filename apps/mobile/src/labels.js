// Every word the main screen shows or VoiceOver reads, in English and French (P7-T06). One table,
// so a missing translation is easy to spot (the Phase 7 smoke check compares the two languages).
// Spoken error sentences are in errorMessages.js.

export const LABELS = {
  en: {
    talk: { idle: 'Talk', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking' },
    talkHint: 'Ask a question about what the camera sees. Tap again when you have finished.',
    speakingHint: 'Tap to stop the answer and ask again.',
    camera: 'Camera',
    cameraState: {
      live: 'on',
      connecting: 'connecting',
      reconnecting: 'reconnecting',
      paused: 'paused',
      stopped: 'off',
      error: 'problem',
    },
    startCamera: 'Start camera',
    stopCamera: 'Stop camera',
    settings: 'Settings',
    settingsHint: 'Stop the camera first.',
    language: 'English',
    languageLabel: 'Language: English',
    languageHint: 'Switches to French',
    youAsked: 'You asked',
    answer: 'Answer',
    noAnswer: 'No answer',
    evidence: 'Picture used for the answer',
    frameExpired: 'Picture no longer stored',
  },
  fr: {
    talk: {
      idle: 'Parler',
      listening: 'J’écoute…',
      thinking: 'Je réfléchis…',
      speaking: 'Réponse',
    },
    talkHint: 'Posez une question sur ce que voit la caméra. Touchez encore quand vous avez fini.',
    speakingHint: 'Touchez pour arrêter la réponse et reposer une question.',
    camera: 'Caméra',
    cameraState: {
      live: 'allumée',
      connecting: 'connexion',
      reconnecting: 'reconnexion',
      paused: 'en pause',
      stopped: 'éteinte',
      error: 'problème',
    },
    startCamera: 'Allumer la caméra',
    stopCamera: 'Éteindre la caméra',
    settings: 'Réglages',
    settingsHint: 'Éteignez d’abord la caméra.',
    language: 'Français',
    languageLabel: 'Langue : français',
    languageHint: 'Passe à l’anglais',
    youAsked: 'Votre question',
    answer: 'Réponse',
    noAnswer: 'Pas de réponse',
    evidence: 'Image utilisée pour la réponse',
    frameExpired: 'Image plus enregistrée',
  },
};

/**
 * The publisher reports free text ("reconnecting (try 2, next in 4 s)", P4-T05). The screen and
 * VoiceOver only need which kind of state it is.
 * @param {string} text
 * @returns {keyof typeof LABELS.en.cameraState}
 */
export function cameraStateOf(text) {
  for (const state of ['live', 'connecting', 'reconnecting', 'paused', 'stopped', 'error']) {
    if (text.startsWith(state)) return state;
  }
  return 'connecting'; // 'opening camera'
}

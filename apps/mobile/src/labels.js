// Every word the main screen shows or VoiceOver reads, in English and French (P7-T06). One table,
// so a missing translation is easy to spot (the Phase 7 smoke check compares the two languages).
// Spoken sentences are in spokenMessages.js.

export const LABELS = {
  en: {
    // The big button (D-069): what it says in each phase of a session.
    button: {
      off: 'Start',
      waiting: 'Listening',
      thinking: 'Thinking…',
      speaking: 'Speaking',
    },
    buttonSub: 'Say “Assistant…”',
    startHint: 'Starts the camera and listening. Long-press for two seconds to stop.',
    runningHint: 'Tap to hear how to ask. Long-press for two seconds to stop.',
    camera: 'Camera',
    cameraState: {
      live: 'on',
      connecting: 'connecting',
      reconnecting: 'reconnecting',
      paused: 'paused',
      stopped: 'off',
      error: 'problem',
    },
    stop: 'Stop',
    stopHint: 'Stops the camera and the listening.',
    settings: 'Settings',
    settingsHint: 'Stop the session first.',
    language: 'English',
    languageLabel: 'Language: English',
    languageHint: 'Switches to French',
    youAsked: 'You asked',
    answer: 'Answer',
    noAnswer: 'No answer',
    evidence: 'Picture used for the answer',
    frameExpired: 'Picture no longer stored',
    // Why the answer is what it is (guard, assistant.md). Empty = nothing worth showing.
    guard: {
      ok: '',
      abstained: 'Not enough recent pictures to answer.',
      banned_phrase: 'The AI’s wording was replaced by a fixed answer.',
      low_confidence: 'The AI was not sure.',
      no_evidence: 'The AI did not point to a picture.',
      provider_busy: 'The AI service was busy.',
      daily_limit: 'The AI’s daily limit is used up.',
    },
  },
  fr: {
    button: {
      off: 'Démarrer',
      waiting: 'J’écoute',
      thinking: 'Je réfléchis…',
      speaking: 'Réponse',
    },
    buttonSub: 'Dites « Assistant… »',
    startHint: 'Allume la caméra et l’écoute. Appui long de deux secondes pour arrêter.',
    runningHint:
      'Touchez pour savoir comment poser une question. Appui long de deux secondes pour arrêter.',
    camera: 'Caméra',
    cameraState: {
      live: 'allumée',
      connecting: 'connexion',
      reconnecting: 'reconnexion',
      paused: 'en pause',
      stopped: 'éteinte',
      error: 'problème',
    },
    stop: 'Arrêter',
    stopHint: 'Arrête la caméra et l’écoute.',
    settings: 'Réglages',
    settingsHint: 'Arrêtez d’abord la session.',
    language: 'Français',
    languageLabel: 'Langue : français',
    languageHint: 'Passe à l’anglais',
    youAsked: 'Votre question',
    answer: 'Réponse',
    noAnswer: 'Pas de réponse',
    evidence: 'Image utilisée pour la réponse',
    frameExpired: 'Image plus enregistrée',
    guard: {
      ok: '',
      abstained: 'Pas assez d’images récentes pour répondre.',
      banned_phrase: 'La formulation de l’IA a été remplacée par une réponse fixe.',
      low_confidence: 'L’IA avait un doute.',
      no_evidence: 'L’IA n’a désigné aucune image.',
      provider_busy: 'Le service d’IA était occupé.',
      daily_limit: 'La limite quotidienne de l’IA est atteinte.',
    },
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

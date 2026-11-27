// Speech-to-text on the iPhone (P7-T02, D-008, D-066, D-067). One call to listenOnce() = one
// question: it starts the recognizer, waits for the user to finish (iOS ends it after a short
// silence) and returns the text, or the reason it got none.
//
// Privacy rule (D-067): we ask for the MICROPHONE only, never for iOS "speech recognition"
// permission. On-device recognition needs only the microphone; the server path needs the other
// permission, so without it iOS cannot send the voice to Apple. When the language is not on the
// phone, iOS reports an error and the caller switches to the recording fallback.
import { ExpoSpeechRecognitionModule as Recognizer } from 'expo-speech-recognition';

const LOCALE = { en: 'en-US', fr: 'fr-FR' };
// Safety net: a question is a sentence, not a speech. After this the recognizer is told to stop
// and whatever was heard so far is used.
const MAX_LISTEN_MS = 15000;

/**
 * Turn the library's error code into one of ours.
 *   mic_denied        the user refused the microphone
 *   language_missing  this language cannot be recognised on this phone → recording fallback
 *   no_speech         nothing was said (or nothing understood)
 *   aborted           we cancelled it ourselves
 *   interrupted       a phone call, Siri or an alarm took the audio
 *   stt_failed        anything else
 * @param {string} code
 */
function ourError(code) {
  switch (code) {
    // listenOnce() checks the microphone before starting, so "not allowed" here means iOS wanted
    // the server path (language not on the phone), which needs the permission we never ask for.
    case 'not-allowed':
    case 'language-not-supported':
    case 'service-not-allowed':
    case 'network': // the server path was tried: the language is not on the phone
      return 'language_missing';
    case 'no-speech':
    case 'speech-timeout':
      return 'no_speech';
    case 'aborted':
      return 'aborted';
    case 'interrupted':
      return 'interrupted';
    default:
      return 'stt_failed';
  }
}

/**
 * Ask for the microphone (once; iOS remembers the answer).
 * @returns {Promise<boolean>}
 */
export async function ensureMicrophone() {
  const permission = await Recognizer.requestMicrophonePermissionsAsync();
  return permission.granted;
}

/**
 * Listen to one question.
 * @param {'en' | 'fr'} lang
 * @param {() => void} [onReady]  called once the microphone is really recording: the moment to
 *   beep "speak now". Beeping earlier lost the first words (P7 by-ear test: "Is there a chair?"
 *   arrived as "A chair"), because iOS needs a moment to start the audio.
 * @returns {Promise<{ text: string } | { error: string }>}
 */
export async function listenOnce(lang, onReady) {
  if (!(await ensureMicrophone())) return { error: 'mic_denied' };

  return new Promise((resolve) => {
    let heard = ''; // the best transcript so far (results get better while the user speaks)
    let finished = false;
    const subscriptions = [];

    function finish(result) {
      if (finished) return; // 'error' is followed by 'end'; only the first one counts
      finished = true;
      clearTimeout(timer);
      subscriptions.forEach((subscription) => subscription.remove());
      resolve(result);
    }
    const heardResult = () => (heard.trim() ? { text: heard.trim() } : { error: 'no_speech' });

    subscriptions.push(
      Recognizer.addListener('audiostart', () => onReady?.()),
      Recognizer.addListener('result', (event) => {
        heard = event.results[0]?.transcript ?? heard;
        if (event.isFinal) finish(heardResult());
      }),
      Recognizer.addListener('nomatch', () => finish({ error: 'no_speech' })),
      Recognizer.addListener('error', (event) => {
        console.log(`[listen] error ${event.error}: ${event.message}`); // TEMP P7 by-ear debug
        finish({ error: ourError(event.error) });
      }),
      Recognizer.addListener('end', () => finish(heardResult())),
    );
    const timer = setTimeout(() => Recognizer.stop(), MAX_LISTEN_MS);

    Recognizer.start({
      lang: LOCALE[lang],
      requiresOnDeviceRecognition: true,
      continuous: false, // iOS ends the session by itself after a pause
      interimResults: true, // keeps `heard` up to date, so the 15 s safety stop keeps what was said
      addsPunctuation: true,
      maxAlternatives: 1,
      // iOS audio: record + play in one session, and play through the loudspeaker. Without
      // defaultToSpeaker the spoken answer after a question would come out of the quiet earpiece.
      iosCategory: {
        category: 'playAndRecord',
        categoryOptions: ['defaultToSpeaker', 'allowBluetooth'],
        mode: 'default',
      },
    });
  });
}

/** Stop listening now and drop what was heard (Stop, an alert, the hint, the screen closing). */
export function cancelListening() {
  Recognizer.abort();
}

// Short sounds + vibrations that tell a blind user what the app is doing without words (P7-T05).
// Each cue is a sound and a haptic together, so it still works with the sound off or in a noisy
// street. The sounds are sine tones made by scripts/make-sounds.sh.
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import * as Haptics from 'expo-haptics';

// Metro turns an imported sound file into an asset reference the player can load.
import alertSound from '../assets/sounds/alert.wav';
import errorSound from '../assets/sounds/error.wav';
import listenSound from '../assets/sounds/listen.wav';
import sentSound from '../assets/sounds/sent.wav';

const CUES = {
  // name: [sound file, length in ms, vibration]
  listen: [listenSound, 240, () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)],
  sent: [sentSound, 100, () => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)],
  error: [errorSound, 300, () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)],
  alert: [
    alertSound,
    360,
    () => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
  ],
};

// One player per sound, made on first use and kept (loading a file at every tap would lag).
const players = {};

/**
 * Once at start, and never changed afterwards: the app records and plays (listening, beeps and
 * speech take turns all session long), through the loudspeaker, even with the silent switch on — a
 * blind user relies on the sounds. Switching this mode around every question made iOS refuse with
 * "insufficient priority" (OSStatus 561017449) while the microphone was busy, in the P7 by-ear test.
 */
export async function prepareAudio() {
  try {
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
  } catch (error) {
    console.warn(`audio mode not set: ${error.message}`); // sounds may follow the silent switch
  }
}

/**
 * Play a cue. Resolves when the sound is over, so the caller can wait before opening the
 * microphone (otherwise the recognizer would hear our own beep).
 * @param {'listen' | 'sent' | 'error' | 'alert'} name
 * @returns {Promise<void>}
 */
export function cue(name) {
  const [source, lengthMs, vibrate] = CUES[name];
  try {
    players[name] ??= createAudioPlayer(source);
    players[name].seekTo(0);
    players[name].play();
  } catch (error) {
    console.warn(`cue ${name} not played: ${error.message}`); // the vibration still tells
  }
  vibrate().catch(() => {});
  return new Promise((resolve) => setTimeout(resolve, lengthMs));
}

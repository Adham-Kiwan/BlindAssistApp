// The recording fallback (P7-T02, D-066): when the phone cannot turn speech into text itself
// (language not downloaded), the question is recorded as a short m4a file and sent to
// POST /api/ask, where Gemini transcribes it. A hook because expo-audio creates its recorder with
// one (useAudioRecorder).
//
// When to stop, without a second tap — a simple loudness rule, checked 5 times a second:
//   - the level went above SPEECH_DB at least once (the user started talking), and
//   - then stayed below SILENCE_DB for SILENCE_MS (the user stopped).
// Also: nobody spoke within NO_SPEECH_MS → stop, nothing to send; never longer than MAX_MS.
import { RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import { useRef } from 'react';

const CHECK_EVERY_MS = 200;
const SPEECH_DB = -35; // metering is in dBFS: 0 = loudest, about -60 = a quiet room
const SILENCE_DB = -45;
const SILENCE_MS = 1500;
const NO_SPEECH_MS = 6000;
const MAX_MS = 12000;

// Small file: one voice, low bit rate. The 2 MB upload limit (assistant.md) is ~4 min of this.
const OPTIONS = {
  ...RecordingPresets.LOW_QUALITY,
  numberOfChannels: 1,
  isMeteringEnabled: true,
};

export function useFallbackRecorder() {
  const recorder = useAudioRecorder(OPTIONS);
  const stopRef = useRef(/** @type {null | (() => void)} */ (null));

  /**
   * Record one question.
   * @returns {Promise<string | null>}  file:// address, or null when nobody spoke
   */
  async function record() {
    // iOS must be told that this app records; without it the recorder stays silent.
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();

    const spoke = await new Promise((resolve) => {
      let heardSpeech = false;
      let quietSince = null;
      const startedAt = Date.now();
      const timer = setInterval(() => {
        const { metering = -160 } = recorder.getStatus();
        const now = Date.now();
        if (metering > SPEECH_DB) heardSpeech = true;
        quietSince = metering < SILENCE_DB ? (quietSince ?? now) : null;
        if (heardSpeech && quietSince !== null && now - quietSince >= SILENCE_MS) done(true);
        else if (!heardSpeech && now - startedAt >= NO_SPEECH_MS) done(false);
        else if (now - startedAt >= MAX_MS) done(heardSpeech);
      }, CHECK_EVERY_MS);
      function done(result) {
        clearInterval(timer);
        stopRef.current = null;
        resolve(result);
      }
      // A second tap ends the recording at once (and counts as "spoke").
      stopRef.current = () => done(true);
    });

    await recorder.stop();
    // Back to playback only, so speech comes out of the loudspeaker, not the earpiece.
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    if (!spoke) {
      deleteRecording(recorder.uri);
      return null;
    }
    return recorder.uri;
  }

  /** Second tap while recording. */
  function finish() {
    stopRef.current?.();
  }

  return { record, finish };
}

/**
 * Delete the recording file. Audio is never kept (CLAUDE.md): called right after the upload,
 * whether it worked or not.
 * @param {string | null} uri
 */
export function deleteRecording(uri) {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (error) {
    console.warn(`recording not deleted: ${error.message}`);
  }
}

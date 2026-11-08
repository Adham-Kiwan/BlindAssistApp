// Opens the camera for streaming (P4-T05).
import { mediaDevices } from 'react-native-webrtc';

/**
 * Open the rear camera at 640×480, 15 fps. There is no audio track: audio is never sent or stored.
 * Call `release()` on the result to turn the camera off.
 * @returns {Promise<import('react-native-webrtc').MediaStream>}
 */
export async function openRearCamera() {
  try {
    return await mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'environment', width: 640, height: 480, frameRate: 15 },
    });
  } catch {
    const error = new Error(
      'could not open the camera (check iPhone Settings → BlindAssist → Camera)',
    );
    error.retryable = false; // trying again cannot change a permission
    throw error;
  }
}

// WHIP client for the iPhone (P4-T04, D-050): publishes one video track to MediaMTX.
// WHIP is a single HTTP exchange: POST our SDP offer, receive the SDP answer.
// After that the phone sends video packets straight to MediaMTX on port 8189.
// Same flow as the browser test page (apps/api/public/dev/publish.js, D-040).
import { RTCPeerConnection, RTCRtpSender } from 'react-native-webrtc';

const ICE_WAIT_MS = 3000;
const POST_TIMEOUT_MS = 10000;
const DELETE_TIMEOUT_MS = 3000;

/** HTTP Basic auth = "user:password" in base64. Only the publisher account may publish (D-036). */
function basicAuth(user, password) {
  return 'Basic ' + btoa(`${user}:${password}`);
}

/** Put H264 first in the codec list: it is what the RTSP sampler is tested with (D-040). */
function preferH264(transceiver) {
  const codecs = RTCRtpSender.getCapabilities('video').codecs;
  const isH264 = (codec) => codec.mimeType.toLowerCase() === 'video/h264';
  const h264 = codecs.filter(isH264);
  if (h264.length > 0) {
    transceiver.setCodecPreferences([...h264, ...codecs.filter((codec) => !isH264(codec))]);
  }
}

/**
 * Wait until the phone has listed all its network addresses (ICE candidates) in the offer, so one
 * POST carries everything ("non-trickle"). Capped: whatever was found by then is enough on a LAN.
 */
function waitForIceGathering(peer) {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ICE_WAIT_MS);
    peer.addEventListener('icegatheringstatechange', () => {
      if (peer.iceGatheringState === 'complete') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

/**
 * The address of this publish session, from the Location header. It may be relative
 * ("/live/whip/<id>"). Built by hand because React Native's URL class does not resolve relative
 * paths: it glues them onto the base, which would give /live/whip/live/whip/<id>.
 */
function sessionUrlFrom(location, whipUrl) {
  if (!location) return null;
  if (location.startsWith('http://') || location.startsWith('https://')) return location;
  const origin = whipUrl.split('/').slice(0, 3).join('/'); // "http:", "", "host:port"
  return origin + location;
}

/** POST the offer. The timeout matters: a wrong Mac address would otherwise hang for a long time. */
async function postOffer(whipUrl, auth, sdp) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POST_TIMEOUT_MS);
  try {
    return await fetch(whipUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp', Authorization: auth },
      body: sdp,
      signal: controller.signal,
    });
  } catch {
    throw new Error(
      'could not reach the server (check the address, same Wi-Fi, Local Network permission)',
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tell MediaMTX this session is over. The timeout matters: with the Wi-Fi gone the request would
 * hang and hold up Stop. If it fails, MediaMTX still notices the closed connection after a few seconds.
 */
async function deleteSession(sessionUrl, auth) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DELETE_TIMEOUT_MS);
  try {
    await fetch(sessionUrl, {
      method: 'DELETE',
      headers: { Authorization: auth },
      signal: controller.signal,
    });
  } catch {
    // nothing to do, see above
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Publish one video track. Does not open the camera, so a later reconnect can reuse the same track.
 * @param {{ whipUrl: string, user: string, password: string,
 *           track: import('react-native-webrtc').MediaStreamTrack,
 *           onConnectionState?: (state: string) => void }} options
 * @returns {Promise<{ stop: () => Promise<void> }>}
 */
export async function publishWhip({ whipUrl, user, password, track, onConnectionState }) {
  const auth = basicAuth(user, password);
  const peer = new RTCPeerConnection();
  // The library announces "closed" a moment after close(). When we closed it ourselves the caller
  // already knows why, and that late "closed" would replace the error message on screen.
  let reportStates = true;
  function closePeer() {
    reportStates = false;
    peer.close();
  }
  try {
    peer.addEventListener('connectionstatechange', () => {
      if (reportStates) onConnectionState?.(peer.connectionState);
    });
    // sendonly: we publish video, we do not expect anything back.
    const transceiver = peer.addTransceiver(track, { direction: 'sendonly' });
    preferH264(transceiver);

    await peer.setLocalDescription(await peer.createOffer());
    await waitForIceGathering(peer);

    const response = await postOffer(whipUrl, auth, peer.localDescription.sdp);
    if (response.status === 401) {
      const error = new Error('wrong publish user or password (401)');
      error.retryable = false; // trying again with the same password cannot work (D-051)
      throw error;
    }
    if (!response.ok) throw new Error(`MediaMTX refused the offer (HTTP ${response.status})`);

    let sessionUrl = sessionUrlFrom(response.headers.get('Location'), whipUrl);
    await peer.setRemoteDescription({ type: 'answer', sdp: await response.text() });

    return {
      /** Tell MediaMTX the session is over, then close. Safe to call more than once. */
      async stop() {
        if (sessionUrl) {
          const url = sessionUrl;
          sessionUrl = null;
          await deleteSession(url, auth);
        }
        closePeer();
      },
    };
  } catch (error) {
    closePeer();
    throw error;
  }
}

// Plays the stream from MediaMTX with WebRTC (WHEP, P5-T02, D-055). Runs in the browser.
// Steps: describe what we can receive (offer) → POST it → apply MediaMTX's answer.
// After that the video packets travel straight from MediaMTX to the browser on port 8189.

const WHEP_PATH = '/live/whep'; // the page's own address; Vite forwards it to MediaMTX (D-054, D-055)
const ICE_WAIT_MS = 3000;

/**
 * Wait until the browser has listed its network addresses in the offer, so one POST carries
 * everything ("non-trickle", D-040). Capped at 3 s: whatever was found is enough on a LAN.
 * @param {RTCPeerConnection} peer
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
 * Start watching the stream. Needs no password: anyone on the LAN may read (D-036).
 * @param {{
 *   onStream: (stream: MediaStream) => void,
 *   onState: (state: RTCPeerConnectionState) => void,
 * }} callbacks  onState reports the connection's health
 * @returns {Promise<{ stop: () => void }>} rejects when MediaMTX refuses, for example with 404
 *   when nobody is publishing
 */
export async function startWhep({ onStream, onState }) {
  const peer = new RTCPeerConnection();
  try {
    peer.addEventListener('connectionstatechange', () => onState(peer.connectionState));
    peer.addEventListener('track', (event) => onStream(new MediaStream([event.track])));
    // recvonly: we only watch. The stream has no audio (D-051), so one video line is enough.
    peer.addTransceiver('video', { direction: 'recvonly' });

    await peer.setLocalDescription(await peer.createOffer());
    await waitForIceGathering(peer);

    const response = await fetch(WHEP_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp' },
      body: peer.localDescription.sdp,
    });
    if (!response.ok) throw new Error(`MediaMTX refused the offer (HTTP ${response.status})`);

    // Location is a relative path like /live/whep/<id>, so it also goes through the proxy.
    const sessionPath = response.headers.get('Location');
    await peer.setRemoteDescription({ type: 'answer', sdp: await response.text() });

    return {
      stop() {
        // If this fails, MediaMTX still notices the closed connection after a few seconds.
        if (sessionPath) fetch(sessionPath, { method: 'DELETE' }).catch(() => {});
        peer.close();
      },
    };
  } catch (error) {
    peer.close();
    throw error;
  }
}

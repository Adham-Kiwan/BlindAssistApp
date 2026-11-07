// Browser webcam publisher (P3-T02, D-040). Runs in the browser, not in Node.
// Steps: camera → RTCPeerConnection → SDP offer → POST to MediaMTX (WHIP) → apply the answer.
// After that the browser sends video packets straight to MediaMTX on port 8189.

const form = document.getElementById('form');
const whipUrlInput = document.getElementById('whipUrl');
const userInput = document.getElementById('user');
const passInput = document.getElementById('pass');
const startButton = document.getElementById('start');
const stopButton = document.getElementById('stop');
const statusText = document.getElementById('status');
const preview = document.getElementById('preview');

// MediaMTX runs on the same machine as the API, so the default WHIP address uses the page's host.
whipUrlInput.value = `http://${location.hostname}:8889/live/whip`;

/** @type {RTCPeerConnection | null} */
let peer = null;
/** @type {MediaStream | null} */
let camera = null;
/** URL of this publish session on MediaMTX (from the Location header); DELETE ends it. */
let sessionUrl = null;

function setStatus(text) {
  statusText.textContent = text;
}

/** Same camera settings the phone will use: 640×480, at most 15 fps, no audio (we never store audio). */
async function openCamera() {
  return navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 15 } },
    audio: false,
  });
}

/** Put H264 first in the codec list, so MediaMTX and the RTSP sampler get the same codec as from the phone. */
function preferH264(transceiver) {
  if (!RTCRtpSender.getCapabilities || !transceiver.setCodecPreferences) return;
  const codecs = RTCRtpSender.getCapabilities('video').codecs;
  const h264 = codecs.filter((c) => c.mimeType === 'video/H264');
  const others = codecs.filter((c) => c.mimeType !== 'video/H264');
  if (h264.length) transceiver.setCodecPreferences([...h264, ...others]);
}

/**
 * Wait until the browser has listed all its network addresses (ICE candidates) in the offer,
 * so one POST carries everything ("non-trickle"). Capped at 3 s: whatever was found is enough on a LAN.
 */
function waitForIceGathering(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

async function start() {
  // Browsers only give camera access on localhost or HTTPS ("secure context").
  if (!navigator.mediaDevices) {
    setStatus('camera not available here: open this page at http://localhost:3000/dev/publish');
    return;
  }
  startButton.disabled = true;
  try {
    setStatus('opening camera…');
    camera = await openCamera();
    preview.srcObject = camera;

    peer = new RTCPeerConnection();
    const pc = peer; // keep a local reference: `peer` becomes null after Stop
    pc.addEventListener('connectionstatechange', () => setStatus(pc.connectionState));
    const track = camera.getVideoTracks()[0];
    // sendonly: we publish video, we do not expect anything back.
    const transceiver = peer.addTransceiver(track, { direction: 'sendonly' });
    preferH264(transceiver);

    setStatus('preparing offer…');
    await peer.setLocalDescription(await peer.createOffer());
    await waitForIceGathering(peer);

    setStatus('sending offer to MediaMTX…');
    const response = await fetch(whipUrlInput.value, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/sdp',
        // HTTP Basic auth = "user:password" in base64. Only the publisher account may publish (D-036).
        Authorization: 'Basic ' + btoa(`${userInput.value}:${passInput.value}`),
      },
      body: peer.localDescription.sdp,
    });
    if (response.status === 401) throw new Error('wrong publish user or password (401)');
    if (!response.ok) throw new Error(`MediaMTX refused the offer (HTTP ${response.status})`);

    // The Location header may be relative ("/live/whip/<id>"): resolve it against the WHIP URL.
    const location = response.headers.get('Location');
    sessionUrl = location ? new URL(location, whipUrlInput.value).href : null;
    await peer.setRemoteDescription({ type: 'answer', sdp: await response.text() });
    setStatus('connecting…');
    stopButton.disabled = false;
  } catch (error) {
    setStatus(`error: ${error.message}`);
    await stop();
  }
}

/** Tell MediaMTX the session is over, then release the camera. Safe to call more than once. */
async function stop() {
  if (sessionUrl) {
    const auth = 'Basic ' + btoa(`${userInput.value}:${passInput.value}`);
    // If this fails, MediaMTX still notices the closed connection after a few seconds.
    await fetch(sessionUrl, { method: 'DELETE', headers: { Authorization: auth } }).catch(() => {});
    sessionUrl = null;
  }
  peer?.close();
  peer = null;
  camera?.getTracks().forEach((t) => t.stop());
  camera = null;
  preview.srcObject = null;
  startButton.disabled = false;
  stopButton.disabled = true;
  if (!statusText.textContent.startsWith('error')) setStatus('stopped');
}

form.addEventListener('submit', (event) => {
  event.preventDefault(); // no page reload
  start();
});
stopButton.addEventListener('click', stop);

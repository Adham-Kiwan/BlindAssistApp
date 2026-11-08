import { useEffect, useRef } from 'react';
import { useWhepPlayer } from '../api/useWhepPlayer.js';

/** The text over the video, or null when the picture should be seen on its own. */
function messageFor(phase, error) {
  if (phase === 'waiting') return 'Waiting for the camera.';
  if (phase === 'connecting') return 'Connecting to the video…';
  if (phase === 'retrying') {
    return `Trying again (${error}). If this continues, check that LAN_IP in .env is this Mac's address.`;
  }
  return null;
}

/**
 * The live picture from the phone. The <video> element stays on the page in every phase.
 * @param {{ streamState: 'offline'|'connecting'|'live'|'unknown' }} props
 */
export default function LiveVideo({ streamState }) {
  const { phase, stream, error } = useWhepPlayer(streamState);
  const videoRef = useRef(null);

  // srcObject is a property with no JSX attribute, so it has to be set on the element by hand.
  useEffect(() => {
    videoRef.current.srcObject = stream;
  }, [stream]);

  const message = messageFor(phase, error);

  // muted: the stream has no audio, and browsers only start video by themselves when it is muted.
  return (
    <div className="video-frame">
      <video ref={videoRef} autoPlay muted playsInline aria-label="Live camera video" />
      {message && <p className="video-message">{message}</p>}
    </div>
  );
}

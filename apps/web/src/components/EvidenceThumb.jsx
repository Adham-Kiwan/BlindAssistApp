import { useState } from 'react';

/**
 * The thumbnail of one evidence frame of an answer (P6-T13). Questions are kept longer than frames
 * (retention deletes old frames, D-034), so the picture can be gone: then the API answers 404, the
 * <img> fires `error`, and a grey "Frame expired" box replaces it. The rest of the row still works.
 * @param {{ frameId: number }} props
 */
export default function EvidenceThumb({ frameId }) {
  const [missing, setMissing] = useState(false);
  if (missing) {
    return (
      <span
        className="evidence-thumb evidence-missing"
        data-frame-id={frameId}
        role="img"
        aria-label={`Frame ${frameId} expired`}
      >
        Frame {frameId} expired
      </span>
    );
  }
  return (
    <img
      className="evidence-thumb"
      data-frame-id={frameId}
      src={`/api/frames/${frameId}/thumb`}
      alt={`Evidence frame ${frameId}`}
      loading="lazy"
      onError={() => setMissing(true)}
    />
  );
}

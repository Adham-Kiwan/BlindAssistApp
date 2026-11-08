import { objectChips } from '../api/frameChips.js';

/**
 * One stored frame: thumbnail, time, session, OCR text and object chips (P5-T04).
 * It takes the API's Frame shape, the same one every search endpoint returns.
 * @param {{ frame: import('@blindassist/shared').Frame }} props
 */
export default function FrameRow({ frame }) {
  const time = new Date(frame.captured_at).toLocaleString(); // in the viewer's own time zone
  const chips = objectChips(frame.objects);

  return (
    <li className="frame-row" data-frame-id={frame.id} data-session-id={frame.session_id}>
      {/* lazy: rows scrolled out of view do not fetch their picture until they are needed */}
      <img
        className="frame-thumb"
        src={frame.thumb_url}
        alt={`Frame captured at ${time}`}
        loading="lazy"
      />
      <div className="frame-details">
        <p className="frame-meta">
          <time dateTime={frame.captured_at}>{time}</time> · Session {frame.session_id}
        </p>
        {frame.ocr_text ? (
          <p className="frame-text">{frame.ocr_text}</p>
        ) : (
          <p className="frame-text frame-text-empty">No text read</p>
        )}
        {chips.length > 0 && (
          <ul className="chips" aria-label="Objects detected">
            {chips.map(({ label, count }) => (
              <li key={label} className="chip">
                {count > 1 ? `${label} ×${count}` : label}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

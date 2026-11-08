// Colour family for each value. Unknown values fall back to grey.
const TONES = {
  connected: 'good',
  live: 'good',
  connecting: 'waiting',
  reconnecting: 'waiting',
};

/**
 * A small "Label: value" pill. The value is always written out, so colour is never the only signal.
 * @param {{ label: string, value: string }} props
 */
export default function StatusBadge({ label, value }) {
  return (
    <span className="badge" data-tone={TONES[value] ?? 'neutral'}>
      {label}: {value}
    </span>
  );
}

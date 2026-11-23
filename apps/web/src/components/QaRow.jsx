import { useState } from 'react';
import { qaEntrySchema } from '@blindassist/shared';
import { apiPost } from '../api/client.js';
import { GUARD_LABELS, formatMs } from '../api/qaLabels.js';
import EvidenceThumb from './EvidenceThumb.jsx';

/**
 * One question and its answer (P6-T13): what was asked, what the user heard, why (guard), which
 * frames were the evidence, how long it took, and 👍/👎 buttons. Clicking the active button
 * clears the feedback again.
 * @param {{ entry: import('@blindassist/shared').QaEntry, onChanged: () => void }} props
 */
export default function QaRow({ entry, onChanged }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const time = new Date(entry.asked_at).toLocaleString();

  async function sendFeedback(value) {
    setSaving(true);
    setError(null);
    try {
      await apiPost(
        `/api/qa/${entry.id}/feedback`,
        { value: entry.feedback === value ? null : value },
        qaEntrySchema,
      );
      onChanged(); // reload the list so the saved value is shown
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="qa-row" data-qa-id={entry.id} data-guard={entry.guard}>
      <p className="frame-meta">
        <time dateTime={entry.asked_at}>{time}</time> · {entry.lang.toUpperCase()} · {entry.intent}{' '}
        · {entry.provider} · {formatMs(entry.latency_ms.total)}
      </p>
      <p className="qa-question">“{entry.question}”</p>
      <p className="qa-answer">{entry.answer}</p>
      <p className={entry.guard === 'ok' ? 'qa-guard' : 'qa-guard qa-guard-replaced'}>
        {GUARD_LABELS[entry.guard]}
        {entry.confidence !== null && ` · confidence ${entry.confidence.toFixed(2)}`}
      </p>
      {entry.evidence_frame_ids.length > 0 && (
        <div className="evidence" aria-label="Evidence frames">
          {entry.evidence_frame_ids.map((id) => (
            <EvidenceThumb key={id} frameId={id} />
          ))}
        </div>
      )}
      <div className="qa-feedback">
        <button
          type="button"
          aria-pressed={entry.feedback === 1}
          aria-label="Good answer"
          disabled={saving}
          onClick={() => sendFeedback(1)}
        >
          👍
        </button>
        <button
          type="button"
          aria-pressed={entry.feedback === -1}
          aria-label="Bad answer"
          disabled={saving}
          onClick={() => sendFeedback(-1)}
        >
          👎
        </button>
        {error && <span role="alert">Feedback not saved: {error}</span>}
      </div>
    </li>
  );
}

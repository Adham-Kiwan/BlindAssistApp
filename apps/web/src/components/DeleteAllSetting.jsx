import { useState } from 'react';
import { deleteAllResultSchema } from '@blindassist/shared';
import { apiDelete } from '../api/client.js';

/**
 * Erase everything (D-034, D-059). A second press is needed because this cannot be undone. The steps
 * are on the page and not in window.confirm, which would freeze the live video and socket updates.
 * @param {{ online: boolean, streamLive: boolean, onDeleted: () => void }} props
 */
export default function DeleteAllSetting({ online, streamLive, onDeleted }) {
  const [step, setStep] = useState('idle'); // idle → confirming → deleting → idle
  const [result, setResult] = useState(null);
  const [problem, setProblem] = useState(null);

  async function deleteEverything() {
    setStep('deleting');
    setProblem(null);
    try {
      const counts = await apiDelete('/api/data', deleteAllResultSchema);
      setResult({ ...counts, streamLive });
      onDeleted();
    } catch (failure) {
      setProblem(`Could not delete: ${failure.message}`);
    } finally {
      setStep('idle');
    }
  }

  return (
    <div className="setting" data-setting="delete">
      <h3>Delete all data</h3>
      <p className="setting-note">
        Removes every session, frame, image and saved question. This cannot be undone.
      </p>
      {step === 'idle' && (
        <button
          type="button"
          className="setting-danger delete-all"
          disabled={!online}
          onClick={() => {
            setResult(null);
            setStep('confirming');
          }}
        >
          Delete all data
        </button>
      )}
      {step !== 'idle' && (
        <div className="setting-row">
          <button
            type="button"
            className="setting-danger delete-confirm"
            disabled={step === 'deleting'}
            onClick={deleteEverything}
          >
            {step === 'deleting' ? 'Deleting…' : 'Yes, delete everything'}
          </button>
          {/* Focus starts here: the button that was pressed is gone, and Enter must not erase data. */}
          <button
            type="button"
            className="delete-cancel"
            autoFocus
            disabled={step === 'deleting'}
            onClick={() => setStep('idle')}
          >
            Cancel
          </button>
        </div>
      )}
      {result && (
        <p role="status">
          Deleted {result.sessions} session(s) and {result.frames} frame(s).
          {result.streamLive &&
            ' The stream is still live, so new frames are being saved until the phone stops.'}
        </p>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}

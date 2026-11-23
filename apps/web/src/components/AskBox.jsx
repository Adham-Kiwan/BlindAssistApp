import { useState } from 'react';
import { qaEntrySchema } from '@blindassist/shared';
import { apiPost } from '../api/client.js';
import { GUARD_LABELS, formatMs } from '../api/qaLabels.js';
import EvidenceThumb from './EvidenceThumb.jsx';

/**
 * Ask the assistant from the dashboard (P6-T14): the same POST /api/ask the phone uses, typed
 * instead of spoken. Useful for sighted testers, the demo, and checking answers without the phone.
 * The answer is shown here; the history below updates by itself through the qa_answered message.
 * @param {{ online: boolean }} props
 */
export default function AskBox({ online }) {
  const [question, setQuestion] = useState('');
  const [lang, setLang] = useState('en');
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  async function ask(event) {
    event.preventDefault(); // a form submit would reload the page
    const text = question.trim();
    if (!text) {
      setError('Type a question first.');
      return;
    }
    setAsking(true);
    setError(null);
    try {
      setResult(await apiPost('/api/ask', { question: text, lang }, qaEntrySchema));
    } catch (failure) {
      setResult(null);
      setError(failure.message);
    } finally {
      setAsking(false);
    }
  }

  return (
    <form className="ask-box search-form" onSubmit={ask} aria-label="Ask the assistant">
      <h3>Ask a question</h3>
      <label className="search-field search-words">
        Question
        <input
          type="text"
          value={question}
          maxLength={300}
          placeholder={
            lang === 'fr' ? 'Qu’est-ce qu’il y a devant moi ?' : 'What is in front of me?'
          }
          onChange={(event) => setQuestion(event.target.value)}
        />
      </label>
      <fieldset className="search-modes">
        <legend>Language</legend>
        <label>
          <input
            type="radio"
            name="ask-lang"
            checked={lang === 'en'}
            onChange={() => setLang('en')}
          />{' '}
          English
        </label>
        <label>
          <input
            type="radio"
            name="ask-lang"
            checked={lang === 'fr'}
            onChange={() => setLang('fr')}
          />{' '}
          Français
        </label>
      </fieldset>
      <button className="search-submit" type="submit" disabled={!online || asking}>
        {asking ? 'Asking…' : 'Ask'}
      </button>
      {!online && <p className="setting-note">Not connected to the server.</p>}

      {/* aria-live: a screen reader reads the answer when it arrives. */}
      <div className="ask-result" aria-live="polite">
        {error && <p role="alert">Could not ask: {error}</p>}
        {result && (
          <div className="qa-row" data-qa-id={result.id} data-guard={result.guard}>
            <p className="qa-answer">{result.answer}</p>
            <p className={result.guard === 'ok' ? 'qa-guard' : 'qa-guard qa-guard-replaced'}>
              {GUARD_LABELS[result.guard]} · {result.intent} · {result.provider} ·{' '}
              {formatMs(result.latency_ms.total)}
            </p>
            {result.evidence_frame_ids.length > 0 && (
              <div className="evidence" aria-label="Evidence frames">
                {result.evidence_frame_ids.map((id) => (
                  <EvidenceThumb key={id} frameId={id} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </form>
  );
}

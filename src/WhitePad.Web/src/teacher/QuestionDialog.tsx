import { useState } from 'react';
import Modal from '../shared/components/Modal';

export const QUESTION_MAX_LENGTH = 280;

interface QuestionDialogProps {
  current: string | null;
  onSend: (question: string | null) => Promise<void>;
  onClose: () => void;
}

/** Writes, changes or removes the question every student sees at the top of their board. */
function QuestionDialog({ current, onSend, onClose }: QuestionDialogProps) {
  const [draft, setDraft] = useState(current ?? '');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (question: string | null) => {
    setSending(true);
    setError(null);
    try {
      await onSend(question);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the question.');
      setSending(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Question for the class" className="td-dialog">
      <form
        onSubmit={event => {
          event.preventDefault();
          const trimmed = draft.trim();
          void send(trimmed.length === 0 ? null : trimmed);
        }}
      >
        <div className="td-question-field">
          <textarea
            id="question"
            className="td-textarea"
            value={draft}
            onChange={event => setDraft(event.target.value)}
            placeholder="e.g. Sketch y = x² − 4 and mark where it crosses the axes"
            maxLength={QUESTION_MAX_LENGTH}
            rows={4}
            autoFocus
            aria-label="Question"
          />
          <span className="td-question-count">{draft.length}/{QUESTION_MAX_LENGTH}</span>
        </div>
        <p className="form-hint">Shown at the top of every student's board. Students tap "Answer" when they're done.</p>
        {error && <p className="error-message" role="alert">{error}</p>}
        <div className="modal-actions">
          {current && (
            <button type="button" className="td-btn danger td-push-left" disabled={sending} onClick={() => void send(null)}>
              Remove question
            </button>
          )}
          <button type="button" className="td-btn" onClick={onClose} disabled={sending}>Cancel</button>
          <button type="submit" className="td-btn primary" disabled={sending || draft.trim().length === 0}>
            {current ? 'Update question' : 'Ask the class'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default QuestionDialog;

import { useRef, useState } from 'react';
import Modal from '../shared/components/Modal';
import { pictureUrl, preparePicture, uploadPicture } from '../shared/boardPicture';
import { readTeacherToken } from './teacherTokenStore';
import { ImageIcon } from './icons';

export const QUESTION_MAX_LENGTH = 280;

/** ask: the first question; next: "Next question" (starts fresh); edit: change what's showing. */
export type QuestionDialogMode = 'ask' | 'next' | 'edit';

export interface QuestionToSend {
  question: string | null;
  pictureId: string | null;
  /** Clear every board and reset answered and confidence (see UpdateQuestion). */
  startFresh: boolean;
}

interface QuestionDialogProps {
  roomId: string;
  mode: QuestionDialogMode;
  currentQuestion: string | null;
  currentPictureId: string | null;
  onSend: (question: QuestionToSend) => Promise<void>;
  onClose: () => void;
}

const TITLES: Record<QuestionDialogMode, string> = {
  ask: 'Question for the class',
  next: 'Next question',
  edit: 'Edit the question',
};

/**
 * Writes the question and/or picks the picture every student sees on their
 * board. "Next question" also clears the boards, so the class starts again
 * together. The picture (a diagram to label, a graph to finish) sits behind
 * students' ink; it can be chosen, dropped in or pasted.
 */
function QuestionDialog({ roomId, mode, currentQuestion, currentPictureId, onSend, onClose }: QuestionDialogProps) {
  const [draft, setDraft] = useState(mode === 'next' ? '' : currentQuestion ?? '');
  // A new question often uses the same diagram, so the picture stays unless changed.
  const [pictureId, setPictureId] = useState<string | null>(currentPictureId);
  const [startFresh, setStartFresh] = useState(mode === 'next');
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const busy = sending || uploading;
  const trimmed = draft.trim();
  const hasContent = trimmed.length > 0 || pictureId !== null;
  // "Next question" with nothing new still starts fresh (a question asked out loud).
  const canSend = !busy && (mode === 'next' ? true : hasContent);

  const addPicture = async (file: Blob) => {
    if (!file.type.startsWith('image/')) {
      setError('That isn\'t a picture. Choose a photo, screenshot or image file.');
      return;
    }
    const token = readTeacherToken(roomId);
    if (!token) {
      setError('This screen can\'t send pictures to the room. Refresh the page and try again.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      setPictureId(await uploadPicture(roomId, token, await preparePicture(file)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn\'t add the picture.');
    } finally {
      setUploading(false);
    }
  };

  const send = async (toSend: QuestionToSend) => {
    setSending(true);
    setError(null);
    try {
      await onSend(toSend);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^.*HubException: /, '') : 'Could not send the question.');
      setSending(false);
    }
  };

  const pastedPicture = (items: DataTransferItemList | null): File | null => {
    for (const item of Array.from(items ?? [])) {
      if (item.kind === 'file' && item.type.startsWith('image/')) return item.getAsFile();
    }
    return null;
  };

  const submitLabel = mode === 'next' ? 'Next question' : mode === 'edit' ? 'Update' : 'Ask the class';

  return (
    <Modal isOpen onClose={onClose} title={TITLES[mode]} className="td-dialog">
      <form
        onSubmit={event => {
          event.preventDefault();
          if (!canSend) return;
          void send({ question: trimmed || null, pictureId, startFresh });
        }}
        onPaste={event => {
          const file = pastedPicture(event.clipboardData?.items ?? null);
          if (!file) return;
          event.preventDefault();
          void addPicture(file);
        }}
      >
        <div className="td-question-field">
          <textarea
            id="question"
            className="td-textarea"
            value={draft}
            onChange={event => setDraft(event.target.value)}
            placeholder={mode === 'next'
              ? 'The next question (or leave it empty and ask it out loud)'
              : 'e.g. Sketch y = x² − 4 and mark where it crosses the axes'}
            maxLength={QUESTION_MAX_LENGTH}
            rows={3}
            autoFocus
            aria-label="Question"
          />
          <span className="td-question-count">{draft.length}/{QUESTION_MAX_LENGTH}</span>
        </div>

        <div
          className={`td-picture-field ${pictureId ? 'has-picture' : ''}`}
          onDragOver={event => {
            if (Array.from(event.dataTransfer.items).some(item => item.kind === 'file')) event.preventDefault();
          }}
          onDrop={event => {
            const file = event.dataTransfer.files[0];
            if (!file) return;
            event.preventDefault();
            void addPicture(file);
          }}
        >
          {pictureId ? (
            <>
              <img className="td-picture-preview" src={pictureUrl(pictureId)} alt="The picture on students' boards" />
              <div className="td-picture-actions">
                <button type="button" className="td-btn small" disabled={busy} onClick={() => fileInputRef.current?.click()}>
                  {uploading ? 'Adding…' : 'Change picture'}
                </button>
                <button type="button" className="td-btn small" disabled={busy} onClick={() => setPictureId(null)}>
                  Remove picture
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="td-picture-add" disabled={busy} onClick={() => fileInputRef.current?.click()}>
              <ImageIcon size={22} />
              <span>
                <strong>{uploading ? 'Adding the picture…' : 'Add a picture'}</strong>
                <span>Choose one, drop it here or paste it (Ctrl+V). It goes behind students' writing.</span>
              </span>
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void addPicture(file);
            }}
          />
        </div>

        {mode !== 'edit' && (
          <label className="td-check">
            <input type="checkbox" checked={startFresh} onChange={event => setStartFresh(event.target.checked)} disabled={busy} />
            <span>
              <strong>Start fresh</strong>
              <span>Clear every board and reset answers and confidence. Also ends Pens down and Show to class.</span>
            </span>
          </label>
        )}

        <p className="form-hint">Shown at the top of every student's board. Students tap "Answer" when they're done.</p>
        {error && <p className="error-message" role="alert">{error}</p>}
        <div className="modal-actions">
          {mode === 'edit' && (
            <button
              type="button"
              className="td-btn danger td-push-left"
              disabled={busy}
              onClick={() => void send({ question: null, pictureId: null, startFresh: false })}
            >
              Remove
            </button>
          )}
          <button type="button" className="td-btn" onClick={onClose} disabled={sending}>Cancel</button>
          <button type="submit" className="td-btn primary" disabled={!canSend}>
            {sending ? 'Sending…' : submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default QuestionDialog;

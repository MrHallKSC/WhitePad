import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { Student } from '../shared/types/messages';
import { GridIcon, RefreshIcon, WifiOffIcon } from './icons';

interface JoinViewProps {
  joinToken: string;
  joinUrl: string;
  students: Student[];
  /** Names as shown (may be "Student 3" while names are hidden). */
  names: Map<string, string>;
  onShowBoards: () => void;
  /** Asks the server for a new join code; rejects with a message on failure. */
  onNewJoinCode: () => Promise<void>;
}

/** Big enough to read from the back of the room: the QR code, the code and who has joined. */
function JoinView({ joinToken, joinUrl, students, names, onShowBoards, onNewJoinCode }: JoinViewProps) {
  const [renewing, setRenewing] = useState(false);
  const [renewed, setRenewed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleNewJoinCode = async () => {
    if (!confirm(
      'Make a new join code?\n\nThe current QR code, link and code stop working. ' +
      'Students already in the room stay connected.',
    )) return;
    setRenewing(true);
    setRenewed(false);
    setError(null);
    try {
      await onNewJoinCode();
      setRenewed(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make a new join code');
    } finally {
      setRenewing(false);
    }
  };

  return (
    <div className="td-join">
      <section className="td-join-card" aria-label="How to join">
        <div className="td-join-qr">
          <QRCodeSVG value={joinUrl} size={512} level="M" marginSize={2} title="QR code to join the room" />
        </div>
        <div className="td-join-details">
          <p className="td-join-step">Scan the QR code with the iPad camera, or go to</p>
          <p className="td-join-url">{joinUrl}</p>
          <p className="td-join-step">Join code</p>
          <p className="td-join-code" aria-label={`Join code ${joinToken.split('').join(' ')}`}>{joinToken}</p>
          <div className="td-join-actions">
            <button type="button" className="td-btn primary" onClick={onShowBoards}>
              <GridIcon size={18} />
              <span>Show boards</span>
            </button>
            <button
              type="button"
              className="td-btn"
              onClick={() => void handleNewJoinCode()}
              disabled={renewing}
              title="Stops the current QR code and link working, e.g. if a photo of it was shared"
            >
              <RefreshIcon size={18} />
              <span>{renewing ? 'Making a new code…' : 'New join code'}</span>
            </button>
          </div>
          {renewed && <p className="td-note" role="status">New code ready. The old one no longer works.</p>}
          {error && <p className="error-message" role="alert">{error}</p>}
        </div>
      </section>

      <section className="td-join-list" aria-label="Students who have joined">
        <h2>{students.length === 0 ? 'Waiting for students…' : `${students.length} joined`}</h2>
        {students.length === 0 ? (
          <p className="td-muted">Students appear here as they join, and can start drawing straight away.</p>
        ) : (
          <ul>
            {students.map(student => (
              <li key={student.studentId} className={student.isConnected === false ? 'is-offline' : ''}>
                {names.get(student.studentId) ?? student.displayName}
                {student.isConnected === false && <WifiOffIcon size={14} className="td-join-offline" />}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default JoinView;

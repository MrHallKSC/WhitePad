import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Student } from '../shared/types/messages';

interface JoinModeProps {
  roomName: string;
  joinToken: string;
  joinUrl: string;
  students: Student[];
  onSwitchToViewer: () => void;
  /** Asks the server for a new join code; rejects with a message on failure. */
  onNewJoinCode: () => Promise<void>;
}

function JoinMode({
  roomName,
  joinToken,
  joinUrl,
  students,
  onSwitchToViewer,
  onNewJoinCode,
}: JoinModeProps) {
  const [isRenewing, setIsRenewing] = useState(false);
  const [renewError, setRenewError] = useState<string | null>(null);
  const [renewed, setRenewed] = useState(false);

  const handleNewJoinCode = async () => {
    if (!confirm(
      'Make a new join code?\n\nThe current QR code, link and code stop working. ' +
      'Students already in the room stay connected.'
    )) return;
    setIsRenewing(true);
    setRenewError(null);
    setRenewed(false);
    try {
      await onNewJoinCode();
      setRenewed(true);
    } catch (e) {
      setRenewError(e instanceof Error ? e.message : 'Could not make a new join code');
    } finally {
      setIsRenewing(false);
    }
  };

  return (
    <div className="join-mode-container">
      <div className="join-mode-header">
        <h1>{roomName}</h1>
        <p className="join-mode-subtitle">Scan QR code or use join code to connect</p>
      </div>

      <div className="join-mode-content">
        <div className="join-code-section">
          <div className="qr-code-large">
            <QRCodeSVG
              value={joinUrl}
              size={300}
              level="M"
              includeMargin={true}
            />
          </div>

          <div className="join-token-display">
            <label>Join Code</label>
            <div className="token-value">{joinToken}</div>
            <p className="join-url-small">{joinUrl}</p>
            <button
              type="button"
              className="button secondary new-join-code-button"
              onClick={() => void handleNewJoinCode()}
              disabled={isRenewing}
              title="Stops the current QR code and link working, e.g. if a photo of it was shared"
            >
              {isRenewing ? 'Making a new code…' : 'New join code'}
            </button>
            {renewed && <p className="new-join-code-note" role="status">New code ready. The old one no longer works.</p>}
            {renewError && <p className="error-message" role="alert">{renewError}</p>}
          </div>
        </div>

        <div className="students-waiting-section">
          <div className="waiting-section-header">
            <h2>Students Joined ({students.length})</h2>
          </div>

          <div className="students-waiting-list">
            {students.length === 0 ? (
              <p className="no-students">No students have joined yet...</p>
            ) : (
              <ul>
                {students.map(student => (
                  <li key={student.studentId} className="student-waiting-item">
                    <div className="student-info">
                      <span className="student-name">{student.displayName}</span>
                      <span className="student-status drawing">Drawing</span>
                    </div>
                    <span className="student-joined-time">
                      {new Date(student.connectedAt).toLocaleTimeString()}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="join-mode-actions">
        <button
          type="button"
          className="button primary large"
          onClick={onSwitchToViewer}
        >
          Switch to Teacher Viewer Mode
        </button>
        {students.length === 0 && (
          <p className="helper-text">Students will appear here as they join and can draw straight away.</p>
        )}
      </div>
    </div>
  );
}

export default JoinMode;

import { useEffect, useState, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { HubConnection } from '@microsoft/signalr';
import { JoinRoomResponse } from '../shared/types/messages';
import { HubMethods } from '../shared/constants/hubContract';
import JoinPage from './JoinPage';
import DrawingPage from './DrawingPage';
import { useStudentConnection } from './hooks/useStudentConnection';
import ConnectionBanner from '../shared/components/ConnectionBanner';

type StudentSession = {
  studentId: string;
  studentSessionToken: string;
  displayName: string;
  isLocked: boolean;
  currentQuestion: string | null;
};

type StoredStudentSession = {
  roomId: string;
  joinToken: string;
  studentSessionToken: string;
};

const storageKey = (roomId: string) => `whitepad.studentSession.${roomId}`;

function readStoredSession(roomId: string, joinToken: string): StoredStudentSession | null {
  try {
    const raw = window.localStorage.getItem(storageKey(roomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredStudentSession;
    if (parsed.roomId !== roomId || parsed.joinToken !== joinToken || !parsed.studentSessionToken) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredSession(roomId: string, joinToken: string, studentSessionToken: string) {
  try {
    window.localStorage.setItem(storageKey(roomId), JSON.stringify({
      roomId,
      joinToken,
      studentSessionToken,
    } satisfies StoredStudentSession));
  } catch {
    // Storage can be unavailable in private/restricted browser modes.
  }
}

function clearStoredSession(roomId: string) {
  try {
    window.localStorage.removeItem(storageKey(roomId));
  } catch {
    // Ignore storage failures.
  }
}

function StudentApp() {
  const [searchParams] = useSearchParams();
  const [studentId, setStudentId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [initialIsLocked, setInitialIsLocked] = useState(false);
  const [initialQuestion, setInitialQuestion] = useState<string | null>(null);
  const [showKickedModal, setShowKickedModal] = useState(false);
  const [hasAttemptedResume, setHasAttemptedResume] = useState(false);
  // Bumped every time the server re-confirms the session (reconnect or rejoin)
  // so DrawingPage re-applies server state and replays the board to the teacher.
  const [sessionVersion, setSessionVersion] = useState(0);
  const studentSessionTokenRef = useRef<string | null>(null);
  const displayNameRef = useRef<string | null>(null);
  const isKickedRef = useRef(false);
  const isRestoringRef = useRef(false);

  const roomId = searchParams.get('roomId');
  const joinToken = searchParams.get('token');

  const handleJoined = useCallback((session: StudentSession) => {
    setStudentId(session.studentId);
    setDisplayName(session.displayName);
    setInitialIsLocked(session.isLocked);
    setInitialQuestion(session.currentQuestion);
    setSessionVersion(v => v + 1);
    studentSessionTokenRef.current = session.studentSessionToken;
    displayNameRef.current = session.displayName;
    isKickedRef.current = false;
    if (roomId && joinToken) {
      writeStoredSession(roomId, joinToken, session.studentSessionToken);
    }
  }, [joinToken, roomId]);

  const handleKickedModalClose = () => {
    setShowKickedModal(false);
    isKickedRef.current = false;
    studentSessionTokenRef.current = null;
    displayNameRef.current = null;
    setStudentId(null);
    setDisplayName(null);
    setInitialIsLocked(false);
    setInitialQuestion(null);
    if (roomId) {
      clearStoredSession(roomId);
    }
  };

  // Stable callback for kicked event
  const handleKicked = useCallback(() => {
    // Never auto-rejoin a student the teacher removed.
    isKickedRef.current = true;
    setShowKickedModal(true);
  }, []);

  const connectionRef = useRef<HubConnection | null>(null);

  // After a reconnect the server sees a brand-new connection id, so it no longer
  // knows which student this is. Resume the session; if the grace period has
  // already expired, rejoin under the same name so the student keeps working.
  const handleReconnected = useCallback(async () => {
    const conn = connectionRef.current;
    const sessionToken = studentSessionTokenRef.current;
    const name = displayNameRef.current;
    if (!conn || !roomId || !joinToken || !sessionToken || !name) return;
    if (isKickedRef.current || isRestoringRef.current) return;

    isRestoringRef.current = true;
    try {
      const resumed: JoinRoomResponse = await conn.invoke(
        HubMethods.ResumeStudentSession,
        roomId,
        joinToken,
        sessionToken
      );
      if (isKickedRef.current) return;

      const response: JoinRoomResponse = resumed.success
        ? resumed
        : await conn.invoke(HubMethods.JoinRoomAsStudent, roomId, joinToken, name);
      if (isKickedRef.current) return;

      if (!response.success || !response.studentId || !response.displayName || !response.studentSessionToken) {
        // Room expired or is full: nothing to restore, send them back to join.
        console.warn('Could not restore student session:', response.error);
        clearStoredSession(roomId);
        studentSessionTokenRef.current = null;
        displayNameRef.current = null;
        setStudentId(null);
        setDisplayName(null);
        return;
      }

      handleJoined({
        studentId: response.studentId,
        studentSessionToken: response.studentSessionToken,
        displayName: response.displayName,
        isLocked: response.isLocked ?? false,
        currentQuestion: response.currentQuestion ?? null,
      });
    } catch (err) {
      // Usually the connection dropped again; the next reconnect retries.
      console.warn('Failed to restore student session after reconnect:', err);
    } finally {
      isRestoringRef.current = false;
    }
  }, [handleJoined, joinToken, roomId]);

  const { connection, error, status, reconnect } = useStudentConnection({
    onKicked: handleKicked,
    onReconnected: handleReconnected,
  });
  connectionRef.current = connection;

  useEffect(() => {
    setHasAttemptedResume(false);
    setStudentId(null);
    setDisplayName(null);
    setInitialIsLocked(false);
    setInitialQuestion(null);
  }, [roomId, joinToken]);

  useEffect(() => {
    if (!roomId || !joinToken || !connection || studentId || hasAttemptedResume) return;

    const stored = readStoredSession(roomId, joinToken);
    if (!stored) {
      setHasAttemptedResume(true);
      return;
    }

    let isCancelled = false;

    const resume = async () => {
      try {
        const response: JoinRoomResponse = await connection.invoke(
          HubMethods.ResumeStudentSession,
          roomId,
          joinToken,
          stored.studentSessionToken
        );

        if (isCancelled) return;

        if (!response.success || !response.studentId || !response.displayName || !response.studentSessionToken) {
          clearStoredSession(roomId);
          setHasAttemptedResume(true);
          return;
        }

        handleJoined({
          studentId: response.studentId,
          studentSessionToken: response.studentSessionToken,
          displayName: response.displayName,
          isLocked: response.isLocked ?? false,
          currentQuestion: response.currentQuestion ?? null,
        });
      } catch (err) {
        console.warn('Failed to resume student session:', err);
        clearStoredSession(roomId);
      } finally {
        if (!isCancelled) {
          setHasAttemptedResume(true);
        }
      }
    };

    resume();

    return () => {
      isCancelled = true;
    };
  }, [connection, handleJoined, hasAttemptedResume, joinToken, roomId, studentId]);

  if (!roomId || !joinToken) {
    return (
      <div className="error-message">
        Invalid join URL. Please use the link provided by your teacher.
      </div>
    );
  }

  if (error) {
    return (
      <div className="join-container">
        <p className="error-message">{error}</p>
        <button
          type="button"
          className="button primary"
          onClick={reconnect}
          disabled={status === 'connecting'}
        >
          {status === 'connecting' ? 'Connecting…' : 'Try again'}
        </button>
        <p className="join-check-link">
          Still not working? <a href="/check">Check your connection</a>
        </p>
      </div>
    );
  }

  if (!connection) {
    return <div className="join-container"><p>Connecting...</p></div>;
  }

  if (!hasAttemptedResume && !studentId) {
    return <div className="join-container"><p>Reconnecting...</p></div>;
  }

  if (!studentId || !displayName) {
    return (
      <JoinPage
        roomId={roomId}
        joinToken={joinToken}
        connection={connection}
        onJoined={handleJoined}
      />
    );
  }

  return (
    <>
      <DrawingPage
        roomId={roomId}
        studentId={studentId}
        displayName={displayName}
        connection={connection}
        initialIsLocked={initialIsLocked}
        initialQuestion={initialQuestion}
        sessionVersion={sessionVersion}
      />

      <ConnectionBanner status={status} onRetry={reconnect} />

      {showKickedModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <h2>You were kicked</h2>
            <p>The teacher has removed you from the session.</p>
            <button type="button" className="button primary" onClick={handleKickedModalClose}>
              Okay
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export default StudentApp;

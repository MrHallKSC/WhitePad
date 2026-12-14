import { useEffect, useState, useCallback, useRef } from 'react';
import { spotlightFrom, type Spotlight } from './hooks/useSpotlight';
import { PENS_UP, pensDownFromJoin, type PensDownState } from '../shared/pensDown';
import { useSearchParams } from 'react-router-dom';
import { HubConnection } from '@microsoft/signalr';
import { JoinRoomResponse } from '../shared/types/messages';
import { HubMethods } from '../shared/constants/hubContract';
import JoinPage from './JoinPage';
import DrawingPage from './DrawingPage';
import { useStudentConnection } from './hooks/useStudentConnection';
import ConnectionBanner from '../shared/components/ConnectionBanner';
import { canSaveSession } from '../shared/sessionStorage';
import { clearSavedBoard } from './boardStore';

type StudentSession = {
  studentId: string;
  studentSessionToken: string;
  displayName: string;
  isLocked: boolean;
  /** "Pens down" for the room, with any countdown. */
  pensDown?: PensDownState;
  /** The board the teacher is showing to the class, if any. */
  spotlight?: Spotlight | null;
  currentQuestion: string | null;
  /** The picture on every student's board with the question. */
  currentPictureId?: string | null;
  /** The room's current join token, if the server sent it. */
  joinToken?: string | null;
};

type StoredStudentSession = {
  roomId: string;
  joinToken: string;
  studentSessionToken: string;
};

const storageKey = (roomId: string) => `whitepad.studentSession.${roomId}`;

// Keys include the socket's account scope and room, independent of join code rotation.
function readStoredSession(roomId: string): StoredStudentSession | null {
  try {
    const raw = window.localStorage.getItem(storageKey(roomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredStudentSession;
    if (parsed.roomId !== roomId || !parsed.studentSessionToken) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredSession(roomId: string, joinToken: string, studentSessionToken: string) {
  try {
    if (!canSaveSession()) return;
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

// Swaps the join token in the address bar without a navigation, so a refresh
// (or a bookmarked tab) uses the current code. React Router doesn't see this
// change, which is intended: the page carries on as it is.
function replaceTokenInAddressBar(joinToken: string) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('token', joinToken);
    window.history.replaceState(window.history.state, '', url.toString());
  } catch {
    // Not fatal: the stored session still resumes after a refresh.
  }
}

function StudentApp() {
  const [searchParams] = useSearchParams();
  const [studentId, setStudentId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [initialIsLocked, setInitialIsLocked] = useState(false);
  const [initialPensDown, setInitialPensDown] = useState<PensDownState>(PENS_UP);
  const [initialSpotlight, setInitialSpotlight] = useState<Spotlight | null>(null);
  const [initialQuestion, setInitialQuestion] = useState<string | null>(null);
  const [initialPictureId, setInitialPictureId] = useState<string | null>(null);
  const [showKickedModal, setShowKickedModal] = useState(false);
  const [replacedMessage, setReplacedMessage] = useState<string | null>(null);
  const [hasAttemptedResume, setHasAttemptedResume] = useState(false);
  // Bumped every time the server re-confirms the session (reconnect or rejoin)
  // so DrawingPage re-applies server state and replays the board to the teacher.
  const [sessionVersion, setSessionVersion] = useState(0);
  const studentSessionTokenRef = useRef<string | null>(null);
  const displayNameRef = useRef<string | null>(null);
  const isKickedRef = useRef(false);
  const isRestoringRef = useRef(false);

  const roomId = searchParams.get('roomId');
  const scope = useRef<string | null>(null);
  const [scopeError, setScopeError] = useState(false);
  const joinToken = searchParams.get('token');
  // The current join token: starts as the link's, and follows the server if the
  // teacher makes a new join code, so a later rejoin (and a refresh) still works.
  const currentJoinTokenRef = useRef(joinToken);
  useEffect(() => {
    currentJoinTokenRef.current = joinToken;
  }, [joinToken]);

  const handleJoined = useCallback((session: StudentSession) => {
    setStudentId(session.studentId);
    setDisplayName(session.displayName);
    setInitialIsLocked(session.isLocked);
    setInitialPensDown(session.pensDown ?? PENS_UP);
    setInitialSpotlight(session.spotlight ?? null);
    setInitialQuestion(session.currentQuestion);
    setInitialPictureId(session.currentPictureId ?? null);
    setSessionVersion(v => v + 1);
    studentSessionTokenRef.current = session.studentSessionToken;
    displayNameRef.current = session.displayName;
    isKickedRef.current = false;
    if (session.joinToken && session.joinToken !== currentJoinTokenRef.current) {
      currentJoinTokenRef.current = session.joinToken;
      replaceTokenInAddressBar(session.joinToken);
    }
    const token = currentJoinTokenRef.current;
    if (roomId && token) {
      writeStoredSession(`${scope.current}:${roomId}`, token, session.studentSessionToken);
    }
  }, [roomId]);

  const handleKickedModalClose = () => {
    setShowKickedModal(false);
    isKickedRef.current = false;
    studentSessionTokenRef.current = null;
    displayNameRef.current = null;
    setStudentId(null);
    setDisplayName(null);
    setInitialIsLocked(false);
    setInitialQuestion(null);
    setInitialPictureId(null);
    if (roomId) {
      clearStoredSession(`${scope.current}:${roomId}`);
      clearSavedBoard(`${scope.current}:${roomId}`); // Removed by the teacher: start again with a blank board.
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
    const joinToken = currentJoinTokenRef.current;
    if (!conn || !roomId || !joinToken || !sessionToken || !name) return;
    if (isKickedRef.current || isRestoringRef.current) return;

    isRestoringRef.current = true;
    try {
      if (await conn.invoke(HubMethods.GetBoardScope) !== scope.current) {
        // Never replay in-memory ink to a different account after a drop.
        window.location.reload();
        return;
      }
      const resumed: JoinRoomResponse = await conn.invoke(
        HubMethods.ResumeStudentSession,
        roomId,
        joinToken,
        sessionToken
      );
      if (isKickedRef.current) return;

      if (resumed.replaced) {
        // Another device or tab signed into this account took the seat: stop
        // without rejoining or wiping shared browser storage.
        studentSessionTokenRef.current = null;
        displayNameRef.current = null;
        setStudentId(null);
        setDisplayName(null);
        setReplacedMessage(resumed.error || 'You joined this room on another device.');
        return;
      }

      const response: JoinRoomResponse = resumed.success
        ? resumed
        : await conn.invoke(HubMethods.JoinRoomAsStudent, roomId, joinToken, name);
      if (isKickedRef.current) return;

      if (!response.success || !response.studentId || !response.displayName || !response.studentSessionToken) {
        // Room expired or is full: nothing to restore, send them back to join.
        console.warn('Could not restore student session:', response.error);
        clearStoredSession(`${scope.current}:${roomId}`);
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
        pensDown: pensDownFromJoin(response),
        spotlight: spotlightFrom(response.spotlight),
        currentQuestion: response.currentQuestion ?? null,
        currentPictureId: response.currentPictureId ?? null,
        joinToken: response.joinToken,
      });
    } catch (err) {
      // Usually the connection dropped again; the next reconnect retries.
      console.warn('Failed to restore student session after reconnect:', err);
    } finally {
      isRestoringRef.current = false;
    }
  }, [handleJoined, roomId]);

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
    setInitialPictureId(null);
  }, [roomId, joinToken]);

  useEffect(() => {
    if (!roomId || !joinToken || !connection || studentId || hasAttemptedResume) return;

    let isCancelled = false;

    const resume = async () => {
      try {
        const account = await connection.invoke<string>(HubMethods.GetBoardScope);
        if (isCancelled) return;
        scope.current = account;
        const stored = readStoredSession(`${account}:${roomId}`);
        if (!stored) return;
        const response: JoinRoomResponse = await connection.invoke(
          HubMethods.ResumeStudentSession,
          roomId,
          joinToken,
          stored.studentSessionToken
        );

        if (isCancelled) return;

        if (!response.success || !response.studentId || !response.displayName || !response.studentSessionToken) {
          if (response.replaced) {
            setReplacedMessage(response.error || 'You joined this room on another device.');
          } else {
            clearStoredSession(`${scope.current}:${roomId}`);
          }
          setHasAttemptedResume(true);
          return;
        }

        handleJoined({
          studentId: response.studentId,
          studentSessionToken: response.studentSessionToken,
          displayName: response.displayName,
          isLocked: response.isLocked ?? false,
        pensDown: pensDownFromJoin(response),
        spotlight: spotlightFrom(response.spotlight),
          currentQuestion: response.currentQuestion ?? null,
          currentPictureId: response.currentPictureId ?? null,
          joinToken: response.joinToken,
        });
      } catch (err) {
        if (!isCancelled) setScopeError(true);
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

  if (scopeError) {
    return <div className="join-container"><button onClick={() => window.location.reload()}>Reconnect</button></div>;
  }

  if (!connection) {
    return <div className="join-container"><p>Connecting...</p></div>;
  }

  if (!hasAttemptedResume && !studentId) {
    return <div className="join-container"><p>Reconnecting...</p></div>;
  }

  if (replacedMessage) {
    return (
      <div className="join-container">
        <p className="error-message">{replacedMessage}</p>
        <button
          type="button"
          className="button primary"
          onClick={() => setReplacedMessage(null)}
        >
          Use this device instead
        </button>
      </div>
    );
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
        storageId={`${scope.current}:${roomId}`}
        signedIn={scope.current !== 'anonymous'}
        studentId={studentId}
        displayName={displayName}
        connection={connection}
        initialIsLocked={initialIsLocked}
        initialPensDown={initialPensDown}
        initialSpotlight={initialSpotlight}
        initialQuestion={initialQuestion}
        initialPictureId={initialPictureId}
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

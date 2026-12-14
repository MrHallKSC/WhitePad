import { useEffect, useState } from 'react';
import { HubConnection } from '@microsoft/signalr';
import { createSignalRConnection } from '../services/signalr';
import { CreateRoomResponse } from '../shared/types/messages';
import { HubMethods } from '../shared/constants/hubContract';
import { forgetTeacherRoom, listTeacherRooms, ReopenableRoom, storeTeacherToken } from './teacherTokenStore';
import { CalendarIcon, ClassIcon, CloseIcon, SchoolIcon } from './icons';
import { DEFAULT_SERVER_SETTINGS, fetchServerSettings, ServerSettings, schoolFeatureNote } from '../shared/serverSettings';
import {
  autoSignIn,
  clearSignInMarker,
  currentReturnUrl,
  signInUrl,
  signOut,
  silentSignInFailed,
  useAccount,
} from '../shared/account';
import { hubErrorMessage, readRememberedStaffCode, rememberStaffCode } from './staffCode';

interface RoomCreatePageProps {
  onRoomCreated: (roomId: string, roomName: string, joinToken: string, joinUrl: string) => void;
  /** Opens the dashboard of a room this browser started (a closed tab, say). */
  onReopenRoom: (roomId: string) => void;
}

// "Last open 14:05", or "Last open yesterday 18:30" for a room from the evening before.
function lastOpenLabel(at: number, now: number): string {
  const when = new Date(at);
  const time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return when.toDateString() === new Date(now).toDateString() ? `Last open ${time}` : `Last open yesterday ${time}`;
}

function RoomCreatePage({ onRoomCreated, onReopenRoom }: RoomCreatePageProps) {
  // Rooms started in this browser that are still kept (closed tabs can reopen them).
  const [myRooms, setMyRooms] = useState<ReopenableRoom[]>(() => listTeacherRooms());
  const [roomName, setRoomName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staffCodeRequired, setStaffCodeRequired] = useState(false);
  const [staffCode, setStaffCode] = useState(readRememberedStaffCode);
  const [rememberCode, setRememberCode] = useState(() => !!readRememberedStaffCode());
  // Null until the server has said how rooms are created.
  const [loadedSettings, setLoadedSettings] = useState<ServerSettings | null>(null);
  const settings = loadedSettings ?? DEFAULT_SERVER_SETTINGS;
  const signInOn = settings.auth !== 'none';
  const account = useAccount(signInOn);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchServerSettings().then(result => {
      if (cancelled) return;
      setLoadedSettings(result);
      if (result.staffCodeRequired) setStaffCodeRequired(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const schoolNote = schoolFeatureNote(settings);

  // School sign-in: try signing in without a sign-in page first (staff are
  // usually signed in to Microsoft already); offer a button if that fails.
  useEffect(() => {
    if (!signInOn || !account || account.signedIn) return;
    if (silentSignInFailed()) {
      clearSignInMarker();
      return;
    }
    setSigningIn(autoSignIn(currentReturnUrl(), true));
  }, [account, signInOn]);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!roomName.trim()) {
      setError('Please enter a room name');
      return;
    }
    if (staffCodeRequired && !staffCode.trim()) {
      setError('Please enter the staff code');
      return;
    }

    setIsCreating(true);
    setError(null);

    let connection: HubConnection | null = null;

    try {
      connection = createSignalRConnection('/hub/whiteboard');
      await connection.start();

      const response: CreateRoomResponse = await connection.invoke(
        HubMethods.CreateRoomWithCode,
        roomName.trim(),
        staffCodeRequired ? staffCode.trim() : null,
      );
      if (staffCodeRequired) rememberStaffCode(rememberCode ? staffCode.trim() : null);

      let joinUrl = response.joinUrl;
      if (import.meta.env.DEV) {
        const parsed = new URL(joinUrl);
        joinUrl = `${window.location.origin}${parsed.pathname}${parsed.search}`;
      }

      if (!response.teacherToken) {
        throw new Error('Server did not issue a teacher token; aborting.');
      }
      storeTeacherToken(response.roomId, response.teacherToken);

      onRoomCreated(response.roomId, response.roomName, response.joinToken, joinUrl);
    } catch (err) {
      console.error('Failed to create room:', err);
      const message = hubErrorMessage(err);
      if (message && /staff code/i.test(message)) {
        rememberStaffCode(null); // A remembered code that no longer works is forgotten.
        setStaffCodeRequired(true);
      }
      setError(message ?? 'Failed to create room. Please try again.');
      setIsCreating(false);

    } finally {
      if (connection) {
        await connection.stop();
      }
    }
  };

  const handleForget = (room: ReopenableRoom) => {
    if (!confirm(`Take "${room.roomName}" off this list?\n\nStudents stay connected, but you won't be able to reopen the room.`)) return;
    forgetTeacherRoom(room.roomId);
    setMyRooms(listTeacherRooms());
  };

  const now = Date.now();
  const roomsList = myRooms.length > 0 && !(account?.signedIn && !account.isTeacher) ? (
    <section className="td-my-rooms" aria-label="Your rooms">
      <h2>Your rooms</h2>
      <p className="td-muted td-my-rooms-hint">Started in this browser. Reopen one to see the boards again.</p>
      <ul>
        {myRooms.map(room => (
          <li key={room.roomId} className="td-my-room">
            <span className="td-my-room-text">
              <strong title={room.roomName}>{room.roomName}</strong>
              <small>{lastOpenLabel(room.lastOpenedAt, now)}</small>
            </span>
            <button type="button" className="td-btn primary small" onClick={() => onReopenRoom(room.roomId)}>
              Reopen
            </button>
            <button
              type="button"
              className="td-icon-btn td-my-room-forget"
              aria-label={`Forget ${room.roomName}`}
              title="Take off this list"
              onClick={() => handleForget(room)}
            >
              <CloseIcon size={16} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  ) : null;

  const accountLine = account?.signedIn ? (
    <p className="td-account">
      Signed in as <strong>{account.name}</strong>
      <span aria-hidden="true"> · </span>
      <button type="button" className="td-link" onClick={() => signOut('/teacher')}>Sign out</button>
    </p>
  ) : null;

  let body: React.ReactNode;
  if (!loadedSettings || (signInOn && (!account || signingIn))) {
    body = <p className="td-muted td-start-checking">{signInOn ? 'Checking your sign-in…' : 'Loading…'}</p>;
  } else if (signInOn && !account?.signedIn) {
    body = (
      <div className="td-start-signin">
        <p>Sign in with your school account to start a room.</p>
        <a className="td-btn primary large" href={signInUrl(currentReturnUrl())}>
          <SchoolIcon size={18} />
          <span>Sign in with school account</span>
        </a>
      </div>
    );
  } else if (signInOn && !account?.isTeacher) {
    body = (
      <div className="td-start-signin">
        <p className="td-start-error" role="alert">Only staff can start rooms.</p>
        <p className="td-muted">Students: scan the QR code on your teacher&apos;s screen instead.</p>
      </div>
    );
  } else {
    body = (
      <form onSubmit={handleCreateRoom} className="td-start-form">
        <div className="form-group">
          <label htmlFor="roomName">Room name</label>
          <input
            id="roomName"
            type="text"
            value={roomName}
            onChange={(e) => setRoomName(e.target.value)}
            placeholder="e.g. 10X Maths, Period 3"
            disabled={isCreating}
            autoFocus
            maxLength={100}
          />
          <p className="form-hint">Students see this name when they join.</p>
        </div>

        {staffCodeRequired && (
          <div className="form-group">
            <label htmlFor="staffCode">Staff code</label>
            <input
              id="staffCode"
              type="password"
              value={staffCode}
              onChange={(e) => setStaffCode(e.target.value)}
              disabled={isCreating}
              autoComplete="off"
              maxLength={200}
            />
            <label className="form-checkbox">
              <input
                type="checkbox"
                checked={rememberCode}
                onChange={(e) => setRememberCode(e.target.checked)}
                disabled={isCreating}
              />
              Remember on this computer
            </label>
            <p className="form-hint">Ask your WhitePad administrator for the code.</p>
          </div>
        )}

        {error && <p className="error-message" role="alert">{error}</p>}

        <button
          type="submit"
          className="td-btn primary large"
          disabled={isCreating || !roomName.trim() || (staffCodeRequired && !staffCode.trim())}
        >
          {isCreating ? 'Creating…' : 'Create room'}
        </button>
      </form>
    );
  }

  return (
    <div className="td-page td-centred td-start">
      <main className="td-card td-start-card">
        <p className="td-brand">WhitePad</p>
        <h1>Start a room</h1>
        <p className="td-muted">Students join with a QR code or a short code, and you see every board live.</p>

        {accountLine}
        {roomsList}
        {body}

        {!(account?.signedIn && !account.isTeacher) && (
          <section className="td-school" aria-label="Your classes">
            <div className="td-school-head">
              <h2>Your classes</h2>
              {!signInOn && (
                <button type="button" className="td-btn small" disabled title={schoolNote}>
                  <SchoolIcon size={16} />
                  <span>Sign in with school account</span>
                </button>
              )}
            </div>
            <div className="td-school-options">
              <button type="button" className="td-school-option" disabled title={schoolNote}>
                <CalendarIcon size={20} />
                <span>
                  <strong>Start your current lesson</strong>
                  <small>The class on your timetable now</small>
                </span>
              </button>
              <button type="button" className="td-school-option" disabled title={schoolNote}>
                <ClassIcon size={20} />
                <span>
                  <strong>Choose a class</strong>
                  <small>Your teaching groups and tutor group</small>
                </span>
              </button>
            </div>
            <p className="td-school-note">{schoolNote}.</p>
          </section>
        )}
      </main>

      <nav className="td-start-links" aria-label="Server tools">
        <a href="/status" target="_blank" rel="noopener">Server status</a>
        <span aria-hidden="true">·</span>
        <a href="/check" target="_blank" rel="noopener">Connection check</a>
      </nav>
    </div>
  );
}

export default RoomCreatePage;

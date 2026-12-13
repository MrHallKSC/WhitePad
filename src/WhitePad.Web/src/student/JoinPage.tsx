import { useCallback, useEffect, useRef, useState } from 'react';
import { spotlightFrom, type Spotlight } from './hooks/useSpotlight';
import { pensDownFromJoin, type PensDownState } from '../shared/pensDown';
import { HubConnection } from '@microsoft/signalr';
import { JoinRoomResponse } from '../shared/types/messages';
import { HubMethods } from '../shared/constants/hubContract';
import { formatVersion } from '../shared/version';
import { useLatest } from '../shared/hooks/useLatest';
import { fetchServerSettings } from '../shared/serverSettings';
import {
  autoSignIn,
  clearSignInMarker,
  currentReturnUrl,
  fetchAccount,
  signInUrl,
  silentSignInFailed,
} from '../shared/account';

/**
 * checking: asking the server about school sign-in.
 * form: type a name (sign-in off, or signing in wasn't possible).
 * account: signed in with a school account, joining under its name.
 * signin: the server needs a school sign-in.
 */
type Phase = 'checking' | 'form' | 'account' | 'signin';

interface JoinPageProps {
  roomId: string;
  joinToken: string;
  connection: HubConnection;
  onJoined: (session: {
    studentId: string;
    studentSessionToken: string;
    displayName: string;
    isLocked: boolean;
    pensDown?: PensDownState;
    spotlight?: Spotlight | null;
    currentQuestion: string | null;
    currentPictureId?: string | null;
    joinToken?: string | null;
  }) => void;
}

function JoinPage({ roomId, joinToken, connection, onJoined }: JoinPageProps) {
  const [name, setName] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('checking');
  // School sign-in is on (offer "Sign in with school account" under the form).
  const [signInOn, setSignInOn] = useState(false);
  const hasJoinedRef = useRef(false);

  // typedName: null when signed in (the server uses the account's name).
  const join = useCallback(async (typedName: string | null) => {
    if (hasJoinedRef.current) return; // Prevent duplicate joins

    try {
      hasJoinedRef.current = true;
      setIsJoining(true);
      setError(null);

      const response: JoinRoomResponse = await connection.invoke(
        HubMethods.JoinRoomAsStudent,
        roomId,
        joinToken,
        typedName
      );

      if (!response.success && response.signInRequired) {
        hasJoinedRef.current = false;
        setIsJoining(false);
        if (!autoSignIn(currentReturnUrl(), false)) setPhase('signin');
        return;
      }

      if (!response.success) {
        setError(response.error || 'Failed to join room');
        hasJoinedRef.current = false;
        setIsJoining(false);
        return;
      }

      onJoined({
        studentId: response.studentId!,
        studentSessionToken: response.studentSessionToken!,
        displayName: response.displayName!,
        isLocked: response.isLocked ?? false,
        pensDown: pensDownFromJoin(response),
        spotlight: spotlightFrom(response.spotlight),
        currentQuestion: response.currentQuestion ?? null,
        currentPictureId: response.currentPictureId ?? null,
        joinToken: response.joinToken,
      });
    } catch (err) {
      console.error('Failed to join room:', err);
      setError('Failed to join room. Please check the link and try again.');
      hasJoinedRef.current = false;
      setIsJoining(false);
    }
  }, [connection, joinToken, onJoined, roomId]);
  const joinRef = useLatest(join);

  // With school sign-in on: a signed-in student joins straight away under their
  // account name. Otherwise try signing in without a sign-in page (school
  // devices are usually signed in to Microsoft already), then fall back to the
  // name form, or to a sign-in button if the server needs a school account.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const settings = await fetchServerSettings();
      if (cancelled) return;
      if (settings.auth === 'none') {
        setPhase('form');
        return;
      }
      setSignInOn(true);
      const account = await fetchAccount();
      if (cancelled) return;
      if (account.signedIn) {
        setName(account.name ?? '');
        setPhase('account');
        void joinRef.current(null);
        return;
      }
      const silentFailed = silentSignInFailed();
      clearSignInMarker();
      if (settings.anonymousStudents) {
        if (!silentFailed && autoSignIn(currentReturnUrl(), true)) return;
        setPhase('form');
      } else if (!autoSignIn(currentReturnUrl(), false)) {
        setPhase('signin');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [joinRef]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter your name');
      return;
    }
    void join(name.trim());
  };

  if (phase === 'checking') {
    return <div className="join-container"><p>Connecting...</p></div>;
  }

  if (phase === 'account' || phase === 'signin') {
    return (
      <div className="join-container">
        <div className="name-modal">
          <h2>Welcome to WhitePad!</h2>
          {phase === 'account' ? (
            <p>{isJoining ? 'Joining as ' : 'Signed in as '}<strong>{name}</strong></p>
          ) : (
            <p>Sign in with your school account to join.</p>
          )}
          {error && <p className="error-message">{error}</p>}
          {phase === 'account' && !isJoining && (
            <button type="button" className="button primary" onClick={() => void join(null)}>
              Try again
            </button>
          )}
          {phase === 'signin' && (
            <a className="button primary" href={signInUrl(currentReturnUrl())}>Sign in with school account</a>
          )}
          <p className="join-check-link">
            Trouble connecting? <a href="/check">Check your connection</a>
          </p>
          <p className="join-version">WhitePad {formatVersion()}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="join-container">
      <div className="name-modal">
        <h2>Welcome to WhitePad!</h2>
        <p>Please enter your name to join the session</p>
        <form onSubmit={handleSubmit}>
          <input
            type="text"
            className="name-input"
            placeholder="Enter your name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={isJoining}
            autoFocus
            maxLength={50}
          />
          {error && <p className="error-message">{error}</p>}
          <button
            type="submit"
            className="button primary"
            disabled={isJoining || !name.trim()}
          >
            {isJoining ? 'Joining...' : 'Join Session'}
          </button>
        </form>
        {signInOn && (
          <p className="join-signin-link">
            <a href={signInUrl(currentReturnUrl())}>Sign in with school account</a>
          </p>
        )}
        <p className="join-check-link">
          Trouble connecting? <a href="/check">Check your connection</a>
        </p>
        <p className="join-version">WhitePad {formatVersion()}</p>
      </div>
    </div>
  );
}

export default JoinPage;

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HubConnectionState } from '@microsoft/signalr';
import { QRCodeSVG } from 'qrcode.react';
import { HubMethods } from '../shared/constants/hubContract';
import type { NewJoinCodeResponse } from '../shared/types/messages';
import ConnectionBanner from '../shared/components/ConnectionBanner';
import { useLatest } from '../shared/hooks/useLatest';
import { APP_BUILD_TIME, formatVersion } from '../shared/version';
import { useTeacherRoomConnection } from './hooks/useTeacherRoomConnection';
import { formatCountdown, PENS_DOWN_CHOICES, pensDownChoiceLabel, usePensDownCountdown } from '../shared/pensDown';
import { pictureUrl, useBoardPicture } from '../shared/boardPicture';
import { BoardPictureContext } from './BoardCanvas';
import { downloadAllBoards, downloadBoard } from './boardDownloads';
import ConfidenceBar from './ConfidenceBar';
import { anonymousNames, arrangeStudents, Confidence, CONFIDENCE_LABELS, TileSize, TileSort, useDashboardPrefs } from './dashboardPrefs';
import FocusView from './FocusView';
import {
  ChevronDownIcon,
  ClearIcon,
  ImageIcon,
  NextIcon,
  DownloadIcon,
  EyeOffIcon,
  GridIcon,
  HandIcon,
  SpotlightIcon,
  TimerIcon,
  LeaveIcon,
  LockIcon,
  MoreIcon,
  PulseIcon,
  QrIcon,
  ListCheckIcon,
  QuestionIcon,
  SchoolIcon,
  ShuffleIcon,
  TableIcon,
  UnlockIcon,
  UsersIcon,
} from './icons';
import JoinView from './JoinView';
import { MenuButton, MenuEntry } from './Menu';
import QuestionDialog, { QuestionDialogMode, QuestionToSend } from './QuestionDialog';
import { schoolFeatureNote, useServerSettings } from '../shared/serverSettings';
import { currentReturnUrl, signInUrl, signOut, useAccount } from '../shared/account';
import StudentTile, { StudentAction } from './StudentTile';

export type ViewMode = 'join' | 'viewer';

interface RoomDashboardProps {
  roomId: string;
  roomName: string;
  joinToken: string;
  joinUrl: string;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onLeaveRoom: () => void;
  onJoinCodeChanged: (joinToken: string, joinUrl: string) => void;
}

const SORT_LABELS: Record<TileSort, string> = { joined: 'Joining order', name: 'Name', confidence: 'Confidence' };
const SIZE_LABELS: Record<TileSize, string> = { s: 'Small', m: 'Medium', l: 'Large' };

const BUILT_DATE = new Date(APP_BUILD_TIME);
const VERSION_FOOTER = (
  <span title={Number.isNaN(BUILT_DATE.getTime()) ? undefined : `Built ${BUILT_DATE.toLocaleString()}`}>
    WhitePad {formatVersion()}
  </span>
);

function RoomDashboard({
  roomId,
  roomName,
  joinToken,
  joinUrl,
  viewMode,
  onViewModeChange,
  onLeaveRoom,
  onJoinCodeChanged,
}: RoomDashboardProps) {
  const {
    connection, students, boards, error, status, currentQuestion, currentPictureId, pensDown, spotlight,
  } = useTeacherRoomConnection(roomId);
  // The picture behind every board's ink, loaded once for all the tiles.
  const picture = useBoardPicture(currentPictureId);
  const spotlightId = spotlight?.studentId ?? null;
  const isFrozen = pensDown.isFrozen;
  // Pens down with a countdown: students are still finishing.
  const countdownSeconds = usePensDownCountdown(pensDown);
  const isCountingDown = isFrozen && countdownSeconds > 0;
  const [prefs, updatePrefs] = useDashboardPrefs();
  const serverSettings = useServerSettings();
  const schoolNote = schoolFeatureNote(serverSettings);
  const signInOn = serverSettings.auth !== 'none';
  const account = useAccount(signInOn);
  const [filter, setFilter] = useState<Confidence | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [questionMode, setQuestionMode] = useState<QuestionDialogMode | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<number | null>(null);

  const names = useMemo(
    () => (prefs.hideNames ? anonymousNames(students) : new Map(students.map(s => [s.studentId, s.displayName]))),
    [students, prefs.hideNames],
  );
  const shown = useMemo(() => arrangeStudents(students, prefs.sort, filter), [students, prefs.sort, filter]);
  const { offlineCount, allLocked, answeredCount } = useMemo(() => {
    let offline = 0;
    let locked = 0;
    let answered = 0;
    for (const s of students) {
      if (s.isConnected === false) offline++;
      if (s.isLocked) locked++;
      if (s.hasAnswered) answered++;
    }
    return {
      offlineCount: offline,
      allLocked: students.length > 0 && locked === students.length,
      answeredCount: answered,
    };
  }, [students]);
  const hasQuestion = !!currentQuestion?.trim();
  const hasPicture = !!currentPictureId;

  const live = useLatest({ connection, students, boards, names, picture });

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 5000);
  }, []);
  useEffect(() => () => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
  }, []);

  const invoke = useCallback(async <T = unknown,>(method: string, ...args: unknown[]): Promise<T> => {
    const conn = live.current.connection;
    if (!conn || conn.state !== HubConnectionState.Connected) {
      throw new Error('Not connected to the server. Try again in a moment.');
    }
    return conn.invoke<T>(method, ...args);
  }, [live]);

  const run = useCallback(async (what: string, action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (err) {
      console.error(`${what} failed:`, err);
      showNotice(err instanceof Error && err.message.startsWith('Not connected') ? err.message : `Couldn't ${what}. Try again.`);
    }
  }, [showNotice]);

  const handleStudentAction = useCallback((action: StudentAction, studentId: string) => {
    const { students: current, boards: currentBoards, names: currentNames, picture: currentPicture } = live.current;
    const student = current.find(s => s.studentId === studentId);
    if (!student) return;
    const name = currentNames.get(studentId) ?? student.displayName;

    switch (action) {
      case 'focus':
        setFocusedId(studentId);
        return;
      case 'spotlight':
        // Names stay off students' screens unless the teacher chooses to show them.
        void run(`show ${name}'s board to the class`, () => invoke(HubMethods.SetSpotlight, roomId, studentId, false));
        return;
      case 'unspotlight':
        void run("take the board off students' screens", () => invoke(HubMethods.SetSpotlight, roomId, null, false));
        return;
      case 'lock':
        void run(`lock ${name}`, () => invoke(HubMethods.LockStudent, roomId, studentId));
        return;
      case 'unlock':
        void run(`unlock ${name}`, () => invoke(HubMethods.UnlockStudent, roomId, studentId));
        return;
      case 'clear':
        if (!confirm(`Clear ${name}'s board? This can't be undone.`)) return;
        void run(`clear ${name}'s board`, () => invoke(HubMethods.ClearStudentBoard, roomId, studentId));
        return;
      case 'download':
        // Files keep real names even while names are hidden on screen.
        void run('save the image', () => downloadBoard(student, currentBoards[studentId], currentPicture));
        return;
      case 'remove':
        if (!confirm(`Remove ${name} from the room?\n\nTheir board is closed on their device.`)) return;
        void run(`remove ${name}`, () => invoke(HubMethods.KickStudent, roomId, studentId));
        return;
    }
  }, [invoke, live, roomId, run]);

  // Close the large view if that student leaves.
  useEffect(() => {
    if (focusedId && !students.some(s => s.studentId === focusedId)) setFocusedId(null);
  }, [focusedId, students]);

  const stepFocus = useCallback((delta: -1 | 1) => {
    setFocusedId(current => {
      if (shown.length === 0) return current;
      const index = shown.findIndex(s => s.studentId === current);
      const next = index < 0 ? 0 : (index + delta + shown.length) % shown.length;
      return shown[next].studentId;
    });
  }, [shown]);
  const closeFocus = useCallback(() => setFocusedId(null), []);

  const handleNewJoinCode = async () => {
    const response = await invoke<NewJoinCodeResponse>(HubMethods.NewJoinCode, roomId);
    if (!response.success || !response.joinToken || !response.joinUrl) {
      throw new Error(response.error || 'Could not make a new join code');
    }
    onJoinCodeChanged(response.joinToken, response.joinUrl);
  };

  const handleLockAll = () => {
    void run(allLocked ? 'unlock everyone' : 'lock everyone', async () => {
      await invoke(allLocked ? HubMethods.UnlockAllStudents : HubMethods.LockAllStudents, roomId);
      if (!allLocked && students.length === 0) showNotice('Locked: students who join now start locked.');
    });
  };

  // "Pens down": nobody can draw or type, and students' screens ask them to look
  // up. With a time chosen (the menu beside it), students first see a
  // countdown and can finish: a timer for the task.
  // Pressed again (also during the countdown) it lets them carry on.
  const handleFreeze = () => {
    const countdown = isFrozen ? 0 : prefs.pensDownSeconds;
    void run(
      isFrozen ? 'let students carry on' : 'put pens down',
      () => invoke(HubMethods.SetFreeze, roomId, !isFrozen, countdown),
    );
  };

  // Picking a time starts it straight away and is remembered for next time.
  const pensDownItems = useMemo<MenuEntry[]>(() => PENS_DOWN_CHOICES.map(seconds => ({
    label: pensDownChoiceLabel(seconds),
    hint: seconds === 0 ? 'Pens down now' : 'Students see the countdown, then pens go down',
    icon: seconds === 0 ? <HandIcon size={18} /> : <TimerIcon size={18} />,
    checked: prefs.pensDownSeconds === seconds,
    onSelect: () => {
      updatePrefs({ pensDownSeconds: seconds });
      void run('put pens down', () => invoke(HubMethods.SetFreeze, roomId, true, seconds));
    },
  })), [prefs.pensDownSeconds, updatePrefs, run, invoke, roomId]);

  const handlePensDownNow = () => {
    void run('put pens down', () => invoke(HubMethods.SetFreeze, roomId, true, 0));
  };

  const handleClearAll = useCallback(() => {
    if (!confirm("Clear every student's board? This can't be undone.")) return;
    void run('clear the boards', () => invoke(HubMethods.ClearAllBoards, roomId));
  }, [invoke, roomId, run]);

  const handleDownloadAll = useCallback(() => {
    setDownloading(true);
    const { students: currentStudents, boards: currentBoards, picture: currentPicture } = live.current;
    void run('save the boards', () => downloadAllBoards(roomName, currentStudents, currentBoards, currentPicture))
      .finally(() => setDownloading(false));
  }, [live, roomName, run]);

  const handleLeave = useCallback(() => {
    if (!confirm(
      'Leave this room?\n\nStudents stay connected, but the room comes off this browser\'s list, ' +
      'so you can\'t reopen it. You can start a new room straight away.',
    )) return;
    onLeaveRoom();
  }, [onLeaveRoom]);

  const sendQuestion = async ({ question, pictureId, startFresh }: QuestionToSend) => {
    await invoke(HubMethods.UpdateQuestion, roomId, question, pictureId, startFresh);
  };

  // Spotlight: one student's board on every student's screen.
  const spotlightStudent = spotlightId ? students.find(s => s.studentId === spotlightId) : undefined;
  const spotlightName = spotlightStudent ? names.get(spotlightStudent.studentId) ?? spotlightStudent.displayName : '';
  const toggleSpotlightName = () => {
    if (!spotlightId) return;
    void run(spotlight?.showName ? 'hide the name' : 'show the name',
      () => invoke(HubMethods.SetSpotlight, roomId, spotlightId, !spotlight?.showName));
  };
  const stopSpotlight = () => {
    void run("take the board off students' screens", () => invoke(HubMethods.SetSpotlight, roomId, null, false));
  };

  const clearQuestion = () => {
    void run('remove the question', () => sendQuestion({ question: null, pictureId: null, startFresh: false }));
  };

  const moreItems = useMemo<MenuEntry[]>(() => [
    {
      label: downloading ? 'Saving boards…' : 'Download all boards',
      hint: 'A zip of images, one per student',
      icon: <DownloadIcon size={18} />,
      onSelect: handleDownloadAll,
      disabled: students.length === 0 || downloading,
    },
    {
      label: 'Confidence summary',
      hint: schoolNote,
      icon: <TableIcon size={18} />,
      onSelect: () => undefined,
      disabled: true,
    },
    {
      label: 'Hide names',
      hint: 'For showing the boards on the projector',
      icon: <EyeOffIcon size={18} />,
      onSelect: () => updatePrefs({ hideNames: !prefs.hideNames }),
      checked: prefs.hideNames,
    },
    'divider',
    { label: 'Clear all boards', icon: <ClearIcon size={18} />, onSelect: handleClearAll, danger: true, disabled: students.length === 0 },
    'divider',
    { label: 'Server status', icon: <PulseIcon size={18} />, onSelect: () => window.open('/status', '_blank', 'noopener') },
    { label: 'Leave room', icon: <LeaveIcon size={18} />, onSelect: handleLeave },
    ...(account?.signedIn
      ? [{
          label: 'Sign out',
          hint: `Signed in as ${account.name}`,
          icon: <SchoolIcon size={18} />,
          // The room carries on; signing back in as the same teacher reopens it.
          onSelect: () => signOut('/teacher'),
        } satisfies MenuEntry]
      : []),
  ], [
    downloading, handleDownloadAll, students.length, schoolNote,
    prefs.hideNames, updatePrefs, handleClearAll, handleLeave, account,
  ]);

  const versionFooter = VERSION_FOOTER;

  if (error) {
    const needsSignIn = signInOn && /sign in/i.test(error);
    return (
      <div className="td-page td-centred">
        <div className="td-card td-error-card">
          <h1>{needsSignIn ? 'Sign in to open this room' : 'This room has closed'}</h1>
          <p className="error-message">{error}</p>
          {needsSignIn ? (
            <a className="td-btn primary" href={signInUrl(currentReturnUrl())}>Sign in</a>
          ) : (
            <button type="button" className="td-btn primary" onClick={onLeaveRoom}>Start a new room</button>
          )}
        </div>
      </div>
    );
  }

  const focusIndex = focusedId ? shown.findIndex(s => s.studentId === focusedId) : -1;
  const focused = focusedId ? students.find(s => s.studentId === focusedId) : undefined;

  return (
    <div className="td-page">
      <ConnectionBanner status={status} onRetry={() => window.location.reload()} />

      <header className="td-topbar">
        <div className="td-room">
          <h1 title={roomName}>{roomName}</h1>
          <p className="td-room-meta">
            <UsersIcon size={16} />
            <span>{students.length} joined</span>
            {offlineCount > 0 && <span className="td-room-offline">· {offlineCount} offline</span>}
          </p>
        </div>

        <div className="td-segmented" role="group" aria-label="View">
          <button type="button" aria-pressed={viewMode === 'viewer'} onClick={() => onViewModeChange('viewer')} title="Everyone's boards">
            <GridIcon size={16} />
            Boards
          </button>
          <button type="button" aria-pressed={viewMode === 'join'} onClick={() => onViewModeChange('join')} title="QR code and join code, for the projector">
            <QrIcon size={16} />
            Join
          </button>
        </div>

        <div className="td-topbar-actions">
          <button
            type="button"
            className="td-code-pill"
            onClick={() => onViewModeChange('join')}
            title="Show the QR code and join code large"
            aria-label={`Join code ${joinToken}. Show it large`}
          >
            <QrIcon size={18} />
            <span className="td-code">{joinToken}</span>
          </button>
          {hasQuestion || hasPicture ? (
            <button
              type="button"
              className="td-btn"
              onClick={() => setQuestionMode('next')}
              title="Clear every board and ask the next question"
            >
              <NextIcon size={18} />
              <span>Next question</span>
            </button>
          ) : (
            <button type="button" className="td-btn" onClick={() => setQuestionMode('ask')}>
              <QuestionIcon size={18} />
              <span>Ask a question</span>
            </button>
          )}
          <div className="td-split">
          <button
            type="button"
            className={`td-btn ${isFrozen ? 'td-btn-frozen' : ''}`}
            onClick={handleFreeze}
            aria-pressed={isFrozen}
            title={isCountingDown
              ? 'Cancel the countdown: students carry on'
              : isFrozen
                ? 'Let students draw and type again'
                : prefs.pensDownSeconds > 0
                  ? `Give students ${pensDownChoiceLabel(prefs.pensDownSeconds)} to finish, then stop all drawing and typing`
                  : 'Stop all drawing and typing, and ask students to look up'}
          >
            {isCountingDown ? <TimerIcon size={18} /> : <HandIcon size={18} />}
            <span className="td-freeze-label">
              {isCountingDown
                ? `Pens down in ${formatCountdown(countdownSeconds)}`
                : isFrozen
                  ? 'Pens up'
                  : prefs.pensDownSeconds > 0 ? `Pens down in ${formatCountdown(prefs.pensDownSeconds)}` : 'Pens down'}
            </span>
          </button>
          {!isFrozen && (
            <MenuButton className="td-btn td-split-more" label="Pens down after…" title="Give students time first" items={pensDownItems}>
              <ChevronDownIcon size={16} />
            </MenuButton>
          )}
          </div>
          <button type="button" className="td-btn" onClick={handleLockAll}>
            {allLocked ? <UnlockIcon size={18} /> : <LockIcon size={18} />}
            <span>{allLocked ? 'Unlock all' : 'Lock all'}</span>
          </button>
          <MenuButton className="td-icon-btn" label="More" items={moreItems} footer={versionFooter}>
            <MoreIcon size={20} />
          </MenuButton>
        </div>
      </header>

      {isCountingDown ? (
        <div className="td-frozen-banner" role="status">
          <TimerIcon size={18} />
          <p className="td-frozen-text">
            Pens down in {formatCountdown(countdownSeconds)}: students can see the countdown and are finishing their answers.
          </p>
          <button type="button" className="td-btn small" onClick={handleFreeze}>Cancel</button>
          <button type="button" className="td-btn small primary" onClick={handlePensDownNow}>Pens down now</button>
        </div>
      ) : isFrozen && (
        <div className="td-frozen-banner" role="status">
          <HandIcon size={18} />
          <p className="td-frozen-text">Pens down: students can't draw or type. Their answers stay on their screens, with “Eyes on your teacher”.</p>
          <button type="button" className="td-btn small primary" onClick={handleFreeze}>Pens up</button>
        </div>
      )}

      {spotlightStudent && (
        <div className="td-spotlight-banner" role="status">
          <SpotlightIcon size={18} />
          <p className="td-spotlight-text">
            {spotlight?.showName
              ? <>Showing {spotlightName}'s board on every student's screen, with their name.</>
              : <>Showing {spotlightName}'s board on every student's screen. Students don't see the name.</>}
          </p>
          <button type="button" className="td-btn small" onClick={toggleSpotlightName}>
            {spotlight?.showName ? 'Hide name' : 'Show name'}
          </button>
          <button type="button" className="td-btn small primary" onClick={stopSpotlight}>Stop showing</button>
        </div>
      )}

      {(hasQuestion || hasPicture) && (
        <div className="td-question-banner" role="status">
          {currentPictureId
            ? <img className="td-question-picture" src={pictureUrl(currentPictureId)} alt="" />
            : <QuestionIcon size={18} />}
          <p className="td-question-text">
            {hasQuestion ? currentQuestion : (
              <span className="td-question-picture-only"><ImageIcon size={16} /> Picture on every student's board</span>
            )}
          </p>
          {hasQuestion && (
            <span className="td-question-answered">
              <strong>{answeredCount}</strong> of {students.length} answered
            </span>
          )}
          <button type="button" className="td-btn small" onClick={() => setQuestionMode('edit')}>Edit</button>
          <button type="button" className="td-btn small" onClick={clearQuestion}>Remove</button>
        </div>
      )}

      <BoardPictureContext.Provider value={picture}>
      {viewMode === 'join' ? (
        <JoinView
          joinToken={joinToken}
          joinUrl={joinUrl}
          students={students}
          names={names}
          onShowBoards={() => onViewModeChange('viewer')}
          onNewJoinCode={handleNewJoinCode}
        />
      ) : (
        <main className="td-boards">
          <div className="td-boards-toolbar">
            <ConfidenceBar students={students} filter={filter} onFilter={setFilter} />
            <div className="td-view-options">
              <div className="td-school-tools" role="group" aria-label="Class tools (coming later)" title={schoolNote}>
                <button type="button" className="td-btn small" disabled title={schoolNote}>
                  <ShuffleIcon size={16} />
                  <span>Pick a student</span>
                </button>
                <button type="button" className="td-btn small" disabled title={schoolNote}>
                  <ListCheckIcon size={16} />
                  <span>Who's missing</span>
                </button>
              </div>
              <label className="td-select">
                <span>Sort</span>
                <select value={prefs.sort} onChange={e => updatePrefs({ sort: e.target.value as TileSort })}>
                  {(Object.keys(SORT_LABELS) as TileSort[]).map(sort => (
                    <option key={sort} value={sort}>{SORT_LABELS[sort]}</option>
                  ))}
                </select>
              </label>
              <div className="td-segmented small" role="group" aria-label="Board size">
                {(Object.keys(SIZE_LABELS) as TileSize[]).map(size => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={prefs.tileSize === size}
                    aria-label={`${SIZE_LABELS[size]} boards`}
                    title={`${SIZE_LABELS[size]} boards`}
                    onClick={() => updatePrefs({ tileSize: size })}
                  >
                    {size.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {students.length === 0 ? (
            <div className="td-empty">
              <div className="td-empty-qr"><QRCodeSVG value={joinUrl} size={180} level="M" marginSize={2} /></div>
              <h2>No one has joined yet</h2>
              <p>Students scan the QR code or enter the join code <strong className="td-code">{joinToken}</strong>.</p>
              <button type="button" className="td-btn primary" onClick={() => onViewModeChange('join')}>
                <QrIcon size={18} />
                <span>Show the join screen</span>
              </button>
            </div>
          ) : shown.length === 0 ? (
            <div className="td-empty">
              <h2>No one is marked “{CONFIDENCE_LABELS[filter ?? 'none']}”</h2>
              <button type="button" className="td-btn" onClick={() => setFilter(null)}>Show everyone</button>
            </div>
          ) : (
            <div className={`td-grid size-${prefs.tileSize}`}>
              {shown.map(student => (
                <StudentTile
                  key={student.studentId}
                  student={student}
                  board={boards[student.studentId]}
                  name={names.get(student.studentId) ?? student.displayName}
                  showAnswered={hasQuestion}
                  isSpotlighted={student.studentId === spotlightId}
                  onAction={handleStudentAction}
                />
              ))}
            </div>
          )}
        </main>
      )}

      {focused && (
        <FocusView
          student={focused}
          board={boards[focused.studentId]}
          name={names.get(focused.studentId) ?? focused.displayName}
          index={Math.max(0, focusIndex)}
          count={shown.length}
          showAnswered={hasQuestion}
          isSpotlighted={focused.studentId === spotlightId}
          onStep={stepFocus}
          onClose={closeFocus}
          onAction={handleStudentAction}
        />
      )}

      </BoardPictureContext.Provider>

      {questionMode && (
        <QuestionDialog
          roomId={roomId}
          mode={questionMode}
          currentQuestion={hasQuestion ? currentQuestion : null}
          currentPictureId={currentPictureId}
          onSend={sendQuestion}
          onClose={() => setQuestionMode(null)}
        />
      )}

      {notice && (
        <div className="td-toast" role="alert">
          {notice}
          <button type="button" className="td-toast-close" onClick={() => setNotice(null)} aria-label="Dismiss">×</button>
        </div>
      )}
    </div>
  );
}

export default RoomDashboard;

import { memo, useCallback, useMemo, useState } from 'react';
import type { Student } from '../shared/types/messages';
import BoardCanvas from './BoardCanvas';
import { confidenceOf, CONFIDENCE_LABELS } from './dashboardPrefs';
import {
  CheckIcon, ClearIcon, DownloadIcon, ExpandIcon, LockIcon, MoreIcon, RemoveUserIcon, SpotlightIcon, UnlockIcon, WifiOffIcon,
} from './icons';
import { MenuButton, MenuEntry, MenuList } from './Menu';
import type { TeacherBoardState } from './teacherBoardState';

export type StudentAction = 'focus' | 'spotlight' | 'unspotlight' | 'lock' | 'unlock' | 'clear' | 'download' | 'remove';

/** The actions on one student, as menu entries (the tile menu and the focus view share them). */
export function studentMenuItems(
  student: Student,
  act: (action: StudentAction) => void,
  includeFocus: boolean,
  isSpotlighted = false,
): MenuEntry[] {
  return [
    ...(includeFocus ? [{ label: 'Show large', icon: <ExpandIcon size={18} />, onSelect: () => act('focus') }] : []),
    isSpotlighted
      ? { label: 'Stop showing to class', icon: <SpotlightIcon size={18} />, onSelect: () => act('unspotlight') }
      : { label: 'Show to class', hint: "On every student's screen", icon: <SpotlightIcon size={18} />, onSelect: () => act('spotlight') },
    student.isLocked
      ? { label: 'Unlock', icon: <UnlockIcon size={18} />, onSelect: () => act('unlock') }
      : { label: 'Lock', icon: <LockIcon size={18} />, onSelect: () => act('lock') },
    { label: 'Clear board', icon: <ClearIcon size={18} />, onSelect: () => act('clear') },
    { label: 'Download image', icon: <DownloadIcon size={18} />, onSelect: () => act('download') },
    'divider',
    { label: 'Remove from room', icon: <RemoveUserIcon size={18} />, onSelect: () => act('remove'), danger: true },
  ];
}

/** Small labels for a student's state: confidence, answered, locked, offline. */
export function StudentBadges(
  { student, showAnswered, isSpotlighted = false }: { student: Student; showAnswered: boolean; isSpotlighted?: boolean },
) {
  const confidence = confidenceOf(student);
  return (
    <span className="td-badges">
      {isSpotlighted && (
        <span className="td-badge td-badge-spotlight" title="Shown on every student's screen">
          <SpotlightIcon size={14} />
          <span className="td-badge-text">On screens</span>
        </span>
      )}
      {confidence !== 'none' && (
        <span className={`td-badge td-conf ${confidence}`} title={`Confidence: ${CONFIDENCE_LABELS[confidence]}`}>
          <span className="td-conf-dot" aria-hidden="true" />
          <span className="td-badge-text">{CONFIDENCE_LABELS[confidence]}</span>
        </span>
      )}
      {showAnswered && student.hasAnswered && (
        <span className="td-badge td-badge-answered" title="Answered the question">
          <CheckIcon size={14} />
          <span className="td-badge-text">Answered</span>
        </span>
      )}
      {student.isLocked && (
        <span className="td-badge td-badge-locked" title="Locked">
          <LockIcon size={14} />
          <span className="td-badge-text">Locked</span>
        </span>
      )}
      {student.isConnected === false && (
        <span className="td-badge td-badge-offline" title="Offline: the board will update when they reconnect">
          <WifiOffIcon size={14} />
          <span className="td-badge-text">Offline</span>
        </span>
      )}
    </span>
  );
}

interface StudentTileProps {
  student: Student;
  board?: TeacherBoardState;
  /** The name to show (may be "Student 3" while names are hidden). */
  name: string;
  showAnswered: boolean;
  /** This board is on every student's screen (spotlight). */
  isSpotlighted?: boolean;
  onAction: (action: StudentAction, studentId: string) => void;
}

function StudentTile({ student, board, name, showAnswered, isSpotlighted = false, onAction }: StudentTileProps) {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const act = useCallback((action: StudentAction) => onAction(action, student.studentId), [onAction, student.studentId]);
  const items = useMemo(() => studentMenuItems(student, act, true, isSpotlighted), [student, act, isSpotlighted]);
  const confidence = confidenceOf(student);
  const typing = board?.inputMode === 'type';
  // Screen readers get the typed answer itself (it is drawn on the canvas).
  const openLabel = typing
    ? `Show ${name}'s typed answer large: ${board?.text.trim() || 'nothing yet'}`
    : `Show ${name}'s board large`;

  const classes = [
    'td-tile',
    `conf-${confidence}`,
    student.isLocked ? 'is-locked' : '',
    student.isConnected === false ? 'is-offline' : '',
    isSpotlighted ? 'is-spotlighted' : '',
  ].filter(Boolean).join(' ');

  return (
    <div
      className={classes}
      data-student-id={student.studentId}
      data-input-mode={typing ? 'type' : 'draw'}
      onContextMenu={event => {
        event.preventDefault();
        setMenuAt({ x: event.clientX, y: event.clientY });
      }}
    >
      <button
        type="button"
        className="td-tile-open"
        onClick={() => act('focus')}
        aria-label={openLabel}
      >
        <BoardCanvas board={board} />
      </button>
      <div className="td-tile-footer">
        <span className="td-tile-name" title={name}>{name}</span>
        <StudentBadges student={student} showAnswered={showAnswered} isSpotlighted={isSpotlighted} />
        <MenuButton className="td-icon-btn td-tile-more" label={`Actions for ${name}`} title="Actions" items={items}>
          <MoreIcon size={18} />
        </MenuButton>
      </div>
      {menuAt && <MenuList items={items} label={`Actions for ${name}`} onClose={closeMenu} at={menuAt} />}
    </div>
  );
}

export default memo(StudentTile);

import { useEffect } from 'react';
import type { Student } from '../shared/types/messages';
import BoardCanvas from './BoardCanvas';
import { ChevronLeftIcon, ChevronRightIcon, ClearIcon, CloseIcon, DownloadIcon, LockIcon, MoreIcon, UnlockIcon } from './icons';
import { MenuButton } from './Menu';
import { StudentAction, StudentBadges, studentMenuItems } from './StudentTile';
import type { TeacherBoardState } from './teacherBoardState';

interface FocusViewProps {
  student: Student;
  board?: TeacherBoardState;
  name: string;
  /** Position in the grid as shown, e.g. 3 of 28. */
  index: number;
  count: number;
  showAnswered: boolean;
  onStep: (delta: -1 | 1) => void;
  onClose: () => void;
  onAction: (action: StudentAction, studentId: string) => void;
}

/** One student's board, large, with the students either side a key press away. */
function FocusView({ student, board, name, index, count, showAnswered, onStep, onClose, onAction }: FocusViewProps) {
  const act = (action: StudentAction) => onAction(action, student.studentId);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (event.target as HTMLElement)?.closest?.('input, textarea, [role="menu"]')) return;
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft') onStep(-1);
      else if (event.key === 'ArrowRight') onStep(1);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, onStep]);

  return (
    <div className="td-focus" role="dialog" aria-modal="true" aria-label={`${name}'s board`}>
      <div className="td-focus-bar">
        <button type="button" className="td-btn" onClick={onClose}>
          <CloseIcon size={18} />
          <span>Back to class</span>
        </button>
        <div className="td-focus-title">
          <h2>{name}</h2>
          <StudentBadges student={student} showAnswered={showAnswered} />
        </div>
        <div className="td-focus-actions">
          <button type="button" className="td-btn" onClick={() => act(student.isLocked ? 'unlock' : 'lock')}>
            {student.isLocked ? <UnlockIcon size={18} /> : <LockIcon size={18} />}
            <span>{student.isLocked ? 'Unlock' : 'Lock'}</span>
          </button>
          <button type="button" className="td-btn" onClick={() => act('clear')}>
            <ClearIcon size={18} />
            <span>Clear</span>
          </button>
          <button type="button" className="td-btn" onClick={() => act('download')}>
            <DownloadIcon size={18} />
            <span>Download</span>
          </button>
          <MenuButton className="td-icon-btn" label={`More actions for ${name}`} items={studentMenuItems(student, act, false)}>
            <MoreIcon size={18} />
          </MenuButton>
        </div>
      </div>

      <div className="td-focus-stage">
        <button
          type="button"
          className="td-step"
          onClick={() => onStep(-1)}
          disabled={count < 2}
          aria-label="Previous student"
          title="Previous student (←)"
        >
          <ChevronLeftIcon size={28} />
        </button>
        <BoardCanvas board={board} className="td-focus-board" />
        <button
          type="button"
          className="td-step"
          onClick={() => onStep(1)}
          disabled={count < 2}
          aria-label="Next student"
          title="Next student (→)"
        >
          <ChevronRightIcon size={28} />
        </button>
      </div>
      <p className="td-focus-count">{index + 1} of {count}</p>
    </div>
  );
}

export default FocusView;

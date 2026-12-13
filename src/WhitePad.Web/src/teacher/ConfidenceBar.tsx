import type { Student } from '../shared/types/messages';
import { Confidence, confidenceCounts, CONFIDENCE_LABELS, CONFIDENCE_ORDER } from './dashboardPrefs';

interface ConfidenceBarProps {
  students: Student[];
  filter: Confidence | null;
  onFilter: (filter: Confidence | null) => void;
}

/** How the class feels, at a glance; choosing a level shows only those students. */
function ConfidenceBar({ students, filter, onFilter }: ConfidenceBarProps) {
  const counts = confidenceCounts(students);
  const total = students.length;

  return (
    <div className="td-confidence" role="group" aria-label="Confidence">
      <div className="td-confidence-meter" aria-hidden="true">
        {total > 0 && CONFIDENCE_ORDER.map(level => counts[level] > 0 && (
          <span key={level} className={`td-meter-part ${level}`} style={{ flexGrow: counts[level] }} />
        ))}
      </div>
      <div className="td-confidence-chips">
        {CONFIDENCE_ORDER.map(level => (
          <button
            key={level}
            type="button"
            className={`td-chip ${level} ${filter === level ? 'active' : ''}`}
            aria-pressed={filter === level}
            title={filter === level ? 'Show everyone' : `Show only "${CONFIDENCE_LABELS[level]}"`}
            onClick={() => onFilter(filter === level ? null : level)}
          >
            <span className="td-conf-dot" aria-hidden="true" />
            {CONFIDENCE_LABELS[level]}
            <span className="td-chip-count">{counts[level]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default ConfidenceBar;

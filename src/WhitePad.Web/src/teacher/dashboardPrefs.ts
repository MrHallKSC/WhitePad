import { useCallback, useState } from 'react';
import type { Student } from '../shared/types/messages';
import { PENS_DOWN_CHOICES } from '../shared/pensDown';

export type TileSize = 's' | 'm' | 'l';
export type TileSort = 'joined' | 'name' | 'confidence';
export type Confidence = 'red' | 'amber' | 'green' | 'none';

/** How the teacher likes the board grid, kept in this browser across rooms. */
export interface DashboardPrefs {
  tileSize: TileSize;
  sort: TileSort;
  /** Tiles say "Student 1, 2…" instead of names, for projecting the grid. */
  hideNames: boolean;
  /** Seconds students get to finish when the teacher presses Pens down (0: straight away). */
  pensDownSeconds: number;
}

export const DEFAULT_DASHBOARD_PREFS: DashboardPrefs = {
  tileSize: 'm',
  sort: 'joined',
  hideNames: false,
  pensDownSeconds: 0,
};

const STORAGE_KEY = 'whitepad.dashboardPrefs';
const TILE_SIZES: TileSize[] = ['s', 'm', 'l'];
const SORTS: TileSort[] = ['joined', 'name', 'confidence'];

export function loadDashboardPrefs(storage: Pick<Storage, 'getItem'> | null = safeStorage()): DashboardPrefs {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DASHBOARD_PREFS };
    const parsed = JSON.parse(raw) as Partial<Record<keyof DashboardPrefs, unknown>>;
    return {
      tileSize: TILE_SIZES.includes(parsed.tileSize as TileSize) ? parsed.tileSize as TileSize : DEFAULT_DASHBOARD_PREFS.tileSize,
      sort: SORTS.includes(parsed.sort as TileSort) ? parsed.sort as TileSort : DEFAULT_DASHBOARD_PREFS.sort,
      hideNames: typeof parsed.hideNames === 'boolean' ? parsed.hideNames : DEFAULT_DASHBOARD_PREFS.hideNames,
      pensDownSeconds: readPensDownSeconds(parsed),
    };
  } catch {
    return { ...DEFAULT_DASHBOARD_PREFS };
  }
}

// One of the offered times; the old on/off setting (0.16) meant 10 seconds.
function readPensDownSeconds(parsed: Record<string, unknown>): number {
  const seconds = parsed.pensDownSeconds;
  if (typeof seconds === 'number' && (PENS_DOWN_CHOICES as readonly number[]).includes(seconds)) return seconds;
  if (parsed.pensDownCountdown === true) return 10;
  return DEFAULT_DASHBOARD_PREFS.pensDownSeconds;
}

export function saveDashboardPrefs(prefs: DashboardPrefs, storage: Pick<Storage, 'setItem'> | null = safeStorage()) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Private browsing or storage full: the choice just lasts for this visit.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function useDashboardPrefs() {
  const [prefs, setPrefs] = useState<DashboardPrefs>(() => loadDashboardPrefs());
  const updatePrefs = useCallback((change: Partial<DashboardPrefs>) => {
    setPrefs(current => {
      const next = { ...current, ...change };
      saveDashboardPrefs(next);
      return next;
    });
  }, []);
  return [prefs, updatePrefs] as const;
}

export function confidenceOf(student: Student): Confidence {
  const level = student.confidenceLevel;
  return level === 'red' || level === 'amber' || level === 'green' ? level : 'none';
}

export const CONFIDENCE_LABELS: Record<Confidence, string> = {
  red: 'Need help',
  amber: 'Unsure',
  green: 'Got it',
  none: 'Not set',
};

/** Shown in this order: who needs the teacher first. */
export const CONFIDENCE_ORDER: Confidence[] = ['red', 'amber', 'green', 'none'];

export function confidenceCounts(students: Student[]): Record<Confidence, number> {
  const counts: Record<Confidence, number> = { red: 0, amber: 0, green: 0, none: 0 };
  for (const student of students) counts[confidenceOf(student)]++;
  return counts;
}

/**
 * The students to show, in order. `students` is in joining order; a filter
 * keeps only one confidence level. Sorting is stable, so ties stay in joining order.
 */
export function arrangeStudents(students: Student[], sort: TileSort, filter: Confidence | null): Student[] {
  const shown = filter ? students.filter(s => confidenceOf(s) === filter) : [...students];
  if (sort === 'name') {
    return shown.sort((a, b) => a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' }));
  }
  if (sort === 'confidence') {
    return shown.sort((a, b) => CONFIDENCE_ORDER.indexOf(confidenceOf(a)) - CONFIDENCE_ORDER.indexOf(confidenceOf(b)));
  }
  return shown;
}

/** "Student 3" names, numbered in joining order so a student keeps their number while sorting. */
export function anonymousNames(students: Student[]): Map<string, string> {
  return new Map(students.map((s, i) => [s.studentId, `Student ${i + 1}`]));
}

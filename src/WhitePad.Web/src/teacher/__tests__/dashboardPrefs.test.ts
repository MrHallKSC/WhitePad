import { describe, expect, it } from 'vitest';
import type { Student } from '../../shared/types/messages';
import {
  anonymousNames,
  arrangeStudents,
  confidenceCounts,
  DEFAULT_DASHBOARD_PREFS,
  loadDashboardPrefs,
  saveDashboardPrefs,
} from '../dashboardPrefs';

const student = (studentId: string, displayName: string, confidenceLevel?: Student['confidenceLevel']): Student => ({
  studentId, displayName, confidenceLevel, connectedAt: '', inputMode: 'draw',
});

const ada = student('1', 'ada', 'green');
const ben = student('2', 'Ben', 'red');
const chloe = student('3', 'Chloe');
const dev = student('4', 'Dev', 'red');
const all = [ada, ben, chloe, dev];

describe('dashboard prefs', () => {
  it('loads defaults, saved values, and ignores rubbish', () => {
    const items = new Map<string, string>();
    const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) };
    expect(loadDashboardPrefs(storage)).toEqual(DEFAULT_DASHBOARD_PREFS);
    expect(DEFAULT_DASHBOARD_PREFS.pensDownCountdown).toBe(false);
    saveDashboardPrefs({ tileSize: 'l', sort: 'name', hideNames: true, pensDownCountdown: true }, storage);
    expect(loadDashboardPrefs(storage)).toEqual({ tileSize: 'l', sort: 'name', hideNames: true, pensDownCountdown: true });
    // Saved before the countdown option existed: it starts off.
    items.set('whitepad.dashboardPrefs', '{"tileSize":"s","sort":"name","hideNames":false}');
    expect(loadDashboardPrefs(storage)).toEqual({ tileSize: 's', sort: 'name', hideNames: false, pensDownCountdown: false });
    items.set('whitepad.dashboardPrefs', '{"tileSize":"xl","sort":7,"hideNames":"yes","pensDownCountdown":1}');
    expect(loadDashboardPrefs(storage)).toEqual(DEFAULT_DASHBOARD_PREFS);
    items.set('whitepad.dashboardPrefs', 'not json');
    expect(loadDashboardPrefs(storage)).toEqual(DEFAULT_DASHBOARD_PREFS);
  });

  it('counts confidence levels', () => {
    expect(confidenceCounts(all)).toEqual({ red: 2, amber: 0, green: 1, none: 1 });
  });

  it('sorts and filters the tiles', () => {
    expect(arrangeStudents(all, 'joined', null)).toEqual(all);
    expect(arrangeStudents(all, 'name', null).map(s => s.displayName)).toEqual(['ada', 'Ben', 'Chloe', 'Dev']);
    expect(arrangeStudents(all, 'confidence', null).map(s => s.displayName)).toEqual(['Ben', 'Dev', 'ada', 'Chloe']);
    expect(arrangeStudents(all, 'joined', 'red')).toEqual([ben, dev]);
    expect(arrangeStudents(all, 'joined', 'amber')).toEqual([]);
    expect(all.map(s => s.displayName)).toEqual(['ada', 'Ben', 'Chloe', 'Dev']); // not changed in place
  });

  it('numbers students in joining order when names are hidden', () => {
    expect(anonymousNames(all).get('3')).toBe('Student 3');
  });
});

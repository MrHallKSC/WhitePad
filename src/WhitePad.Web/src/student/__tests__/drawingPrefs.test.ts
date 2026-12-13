import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, loadPrefs, savePrefs } from '../drawingPrefs';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

describe('drawingPrefs', () => {
  it('starts with the tools on the left, fading on, rail open', () => {
    expect(loadPrefs(memoryStorage())).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS).toEqual({ leftHanded: false, fadeWhileDrawing: true, railCollapsed: false });
  });

  it('remembers what was chosen', () => {
    const storage = memoryStorage();
    savePrefs({ leftHanded: true, fadeWhileDrawing: false, railCollapsed: true }, storage);
    expect(loadPrefs(storage)).toEqual({ leftHanded: true, fadeWhileDrawing: false, railCollapsed: true });
  });

  it('ignores damaged or partial saved values', () => {
    const storage = memoryStorage();
    storage.setItem('whitepad.drawingPrefs', '{"leftHanded":"yes","railCollapsed":true}');
    expect(loadPrefs(storage)).toEqual({ ...DEFAULT_PREFS, railCollapsed: true });
    storage.setItem('whitepad.drawingPrefs', 'not json');
    expect(loadPrefs(storage)).toEqual(DEFAULT_PREFS);
  });
});

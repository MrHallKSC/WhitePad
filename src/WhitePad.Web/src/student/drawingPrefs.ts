import { useCallback, useState } from 'react';

/** How the drawing screen is laid out, kept in this browser across rooms. */
export interface DrawingPrefs {
  /** Tools on the right, so a left hand doesn't cover them. */
  leftHanded: boolean;
  /** Dim the tools while the pen is on the page. */
  fadeWhileDrawing: boolean;
  /** Tool rail folded down to one button. */
  railCollapsed: boolean;
  /** The eraser takes off whole strokes and shapes (on), or rubs out just where it goes (off). */
  eraseWholeStrokes: boolean;
}

export const DEFAULT_PREFS: DrawingPrefs = {
  leftHanded: false,
  fadeWhileDrawing: true,
  railCollapsed: false,
  eraseWholeStrokes: true,
};

const STORAGE_KEY = 'whitepad.drawingPrefs';

export function loadPrefs(storage: Pick<Storage, 'getItem'> | null = safeStorage()): DrawingPrefs {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<Record<keyof DrawingPrefs, unknown>>;
    return {
      leftHanded: typeof parsed.leftHanded === 'boolean' ? parsed.leftHanded : DEFAULT_PREFS.leftHanded,
      fadeWhileDrawing: typeof parsed.fadeWhileDrawing === 'boolean' ? parsed.fadeWhileDrawing : DEFAULT_PREFS.fadeWhileDrawing,
      railCollapsed: typeof parsed.railCollapsed === 'boolean' ? parsed.railCollapsed : DEFAULT_PREFS.railCollapsed,
      eraseWholeStrokes: typeof parsed.eraseWholeStrokes === 'boolean' ? parsed.eraseWholeStrokes : DEFAULT_PREFS.eraseWholeStrokes,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs: DrawingPrefs, storage: Pick<Storage, 'setItem'> | null = safeStorage()) {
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

export function useDrawingPrefs() {
  const [prefs, setPrefs] = useState<DrawingPrefs>(() => loadPrefs());

  const updatePrefs = useCallback((change: Partial<DrawingPrefs>) => {
    setPrefs(current => {
      const next = { ...current, ...change };
      savePrefs(next);
      return next;
    });
  }, []);

  return [prefs, updatePrefs] as const;
}

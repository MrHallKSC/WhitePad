import { useEffect, useState } from 'react';

/** School sign-in on the server (Auth:Mode): off, Microsoft (Entra) or the development stand-in. */
export type AuthMode = 'none' | 'entra' | 'dev';

/** What the server tells the pages (/api/room-settings). */
export interface ServerSettings {
  /** Creating a room needs the staff code (Room:StaffCode). Never true with sign-in on. */
  staffCodeRequired: boolean;
  /** School data (class lists etc.) is switched on (SchoolData:Enabled). */
  schoolData: boolean;
  /** School sign-in. */
  auth: AuthMode;
  /** Students may join without signing in (always true with sign-in off). */
  anonymousStudents: boolean;
}

export const DEFAULT_SERVER_SETTINGS: ServerSettings = {
  staffCodeRequired: false,
  schoolData: false,
  auth: 'none',
  anonymousStudents: true,
};

export function parseServerSettings(value: unknown): ServerSettings {
  const settings = (value ?? {}) as Partial<Record<keyof ServerSettings, unknown>>;
  return {
    staffCodeRequired: settings.staffCodeRequired === true,
    schoolData: settings.schoolData === true,
    auth: settings.auth === 'entra' || settings.auth === 'dev' ? settings.auth : 'none',
    anonymousStudents: settings.anonymousStudents !== false,
  };
}

export async function fetchServerSettings(): Promise<ServerSettings> {
  try {
    const response = await fetch('/api/room-settings', { cache: 'no-store' });
    if (!response.ok) return DEFAULT_SERVER_SETTINGS;
    return parseServerSettings(await response.json());
  } catch {
    // Unknown: don't block the page (the server still checks everything).
    return DEFAULT_SERVER_SETTINGS;
  }
}

export function useServerSettings(): ServerSettings {
  const [settings, setSettings] = useState(DEFAULT_SERVER_SETTINGS);
  useEffect(() => {
    let cancelled = false;
    void fetchServerSettings().then(result => {
      if (!cancelled) setSettings(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return settings;
}

/**
 * Stage 11 (classes, class lists, the random picker, the confidence summary)
 * is planned but not built: its buttons are shown greyed out with this
 * explanation. Once it's built they work when the server has SchoolData:Enabled.
 */
export function schoolFeatureNote(settings: ServerSettings): string {
  if (settings.schoolData) return 'Coming soon';
  return settings.auth === 'none'
    ? 'Available when WhitePad runs on the school server with school sign-in'
    : 'Available when WhitePad is connected to the school\'s class data';
}

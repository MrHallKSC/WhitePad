import { useEffect, useState } from 'react';

/** What the server tells the teacher pages (/api/room-settings). */
export interface RoomSettings {
  /** Creating a room needs the staff code (Room:StaffCode). */
  staffCodeRequired: boolean;
  /** School sign-in and class data are switched on (SchoolData:Enabled). */
  schoolData: boolean;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = { staffCodeRequired: false, schoolData: false };

export async function fetchRoomSettings(): Promise<RoomSettings> {
  try {
    const response = await fetch('/api/room-settings', { cache: 'no-store' });
    if (!response.ok) return DEFAULT_ROOM_SETTINGS;
    const settings = (await response.json()) as Partial<Record<keyof RoomSettings, unknown>>;
    return {
      staffCodeRequired: settings.staffCodeRequired === true,
      schoolData: settings.schoolData === true,
    };
  } catch {
    // Unknown: don't block the form (the server still checks the staff code).
    return DEFAULT_ROOM_SETTINGS;
  }
}

export function useRoomSettings(): RoomSettings {
  const [settings, setSettings] = useState(DEFAULT_ROOM_SETTINGS);
  useEffect(() => {
    let cancelled = false;
    void fetchRoomSettings().then(result => {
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
export function schoolFeatureNote(settings: RoomSettings): string {
  return settings.schoolData
    ? 'Coming soon'
    : 'Available when WhitePad runs on the school server with school sign-in';
}

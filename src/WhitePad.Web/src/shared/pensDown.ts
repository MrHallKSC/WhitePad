import { useEffect, useState } from 'react';
import type { JoinRoomResponse, RoomFrozen } from './types/messages';

/**
 * The times a teacher can give students before pens go down (0: straight
 * away). The longer ones double as a timer for a task.
 */
export const PENS_DOWN_CHOICES = [0, 10, 30, 60, 120, 300] as const;

/** The server's limit (WhiteboardHub.MaxFreezeCountdownSeconds). */
export const MAX_PENS_DOWN_SECONDS = 600;

/** A countdown as shown: "45" under a minute, "4:05" from a minute up. */
export function formatCountdown(seconds: number): string {
  if (seconds < 60) return String(seconds);
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

/** "Straight away", "10 seconds", "1 minute", "5 minutes". */
export function pensDownChoiceLabel(seconds: number): string {
  if (seconds <= 0) return 'Straight away';
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

/**
 * "Pens down" for the room. With a countdown, isFrozen is already true but
 * students can carry on until countdownEndsAt (this device's clock, worked out
 * from the seconds the server sent, so clocks that disagree don't matter).
 */
export interface PensDownState {
  isFrozen: boolean;
  countdownEndsAt: number | null;
}

export const PENS_UP: PensDownState = { isFrozen: false, countdownEndsAt: null };

export function pensDownState(isFrozen: boolean, countdownSeconds = 0, now = Date.now()): PensDownState {
  return {
    isFrozen,
    countdownEndsAt: isFrozen && countdownSeconds > 0 ? now + countdownSeconds * 1000 : null,
  };
}

export function pensDownFromMessage(message: RoomFrozen, now = Date.now()): PensDownState {
  return pensDownState(message.isFrozen, message.countdownSeconds ?? 0, now);
}

export function pensDownFromJoin(response: JoinRoomResponse, now = Date.now()): PensDownState {
  return pensDownState(response.roomSettings?.isFrozen ?? false, response.freezeCountdownSeconds ?? 0, now);
}

/** Whole seconds left on the countdown, rounded up; 0 when there is none or it has ended. */
export function countdownSecondsLeft(state: PensDownState, now = Date.now()): number {
  if (!state.isFrozen || state.countdownEndsAt === null) return 0;
  return Math.max(0, Math.ceil((state.countdownEndsAt - now) / 1000));
}

/** Seconds left on the countdown, kept up to date (re-renders while it runs). */
export function usePensDownCountdown(state: PensDownState): number {
  const [secondsLeft, setSecondsLeft] = useState(() => countdownSecondsLeft(state));

  useEffect(() => {
    setSecondsLeft(countdownSecondsLeft(state));
    if (countdownSecondsLeft(state) === 0) return;
    const timer = window.setInterval(() => {
      const left = countdownSecondsLeft(state);
      setSecondsLeft(left);
      if (left === 0) window.clearInterval(timer);
    }, 200);
    return () => window.clearInterval(timer);
  }, [state]);

  return secondsLeft;
}

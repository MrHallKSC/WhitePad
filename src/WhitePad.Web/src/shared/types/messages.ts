// TypeScript interfaces mirroring C# DTOs
import type { RoomSettings } from './room';

export type BackgroundType = 'none' | 'dotted' | 'lined' | 'squares';
export type PaperColor = 'white' | 'buff' | 'yellow' | 'blue' | 'green' | 'pink' | 'lilac' | 'grey';

export interface StrokePoint {
  x: number;
  y: number;
  pressure: number;
  timestamp?: number;
}

export interface StrokeBatch {
  studentId: string;
  strokeId: string;
  points: StrokePoint[];
  color: string;
  lineWidth: number;
  backgroundType?: BackgroundType;
  paperColor?: PaperColor;
  isEraser?: boolean;
  isComplete: boolean;
}

export interface JoinRoomResponse {
  success: boolean;
  studentId?: string;
  studentSessionToken?: string;
  displayName?: string;
  roomSettings?: RoomSettings;
  isLocked?: boolean;
  currentQuestion?: string | null;
  /** The picture on every student's board with the question (shared/boardPicture.ts). */
  currentPictureId?: string | null;
  /** Seconds left before Pens down takes effect (roomSettings.isFrozen is already true). */
  freezeCountdownSeconds?: number;
  /** The board being shown to the class, if any. */
  spotlight?: SpotlightChanged | null;
  /** The room's current join token (changes when the teacher makes a new join code). */
  joinToken?: string | null;
  error?: string;
  /** The server needs students to sign in with their school account. */
  signInRequired?: boolean;
  /** Another device signed into the same account took over this seat. */
  replaced?: boolean;
}

export interface NewJoinCodeResponse {
  success: boolean;
  joinToken?: string | null;
  joinUrl?: string | null;
  error?: string | null;
}

export interface CreateRoomResponse {
  roomId: string;
  roomName: string;
  joinToken: string;
  teacherToken: string;
  joinUrl: string;
  createdAt: string;
}

export interface ParticipantJoined {
  studentId: string;
  displayName: string;
  connectedAt: string;
  inputMode: string;
  /** The board's shape (width / height); null until the device says. */
  boardAspect?: number | null;
  hasAnswered?: boolean;
  confidenceLevel?: 'none' | 'red' | 'amber' | 'green';
  isLocked?: boolean;
  isConnected?: boolean;
}

export interface ParticipantConnectionChanged {
  studentId: string;
  isConnected: boolean;
}

export interface ParticipantLeft {
  studentId: string;
  reason: string;
  leftAt: string;
}

export interface ConfidenceChanged {
  studentId: string;
  confidenceLevel: 'none' | 'red' | 'amber' | 'green';
}

export interface StrokeUndone {
  studentId: string;
  strokeId: string;
}

export interface BoardCleared {
  studentId: string;
}

export interface StudentLocked {
  studentId: string;
  isLocked: boolean;
}

export interface QuestionChanged {
  question: string | null;
  /** The picture on every student's board (GET /api/pictures/{id}), or null. */
  pictureId?: string | null;
  /** "Next question" with Start fresh: reset answered even if nothing else changed. */
  startFresh?: boolean;
}

/** Drawing or typing the answer. */
export type InputMode = 'draw' | 'type';

/** Longest typed answer the server keeps (WhiteboardHub.MaxTextLength). */
export const MAX_TEXT_LENGTH = 2000;

export interface TextUpdate {
  studentId: string;
  text: string;
}

export interface StudentInputModeChanged {
  studentId: string;
  inputMode: InputMode;
}

/** "Pens down": the teacher froze (or unfroze) the room. */
/** Spotlight: one student's board shown on every student's screen (studentId null: none). */
export interface SpotlightChanged {
  studentId?: string | null;
  /** Sent to students only when the teacher shows the name. */
  displayName?: string | null;
  showName: boolean;
  /** The shown board's shape (width / height), if known. */
  boardAspect?: number | null;
}

/** A student's board changed shape (shared/boardShape.ts). */
export interface BoardAspectChanged {
  studentId: string;
  aspect: number;
}

export interface RoomFrozen {
  isFrozen: boolean;
  /** Seconds students get to finish before pens go down (0: straight away). */
  countdownSeconds?: number;
}

export interface AnsweredChanged {
  studentId: string;
  hasAnswered: boolean;
}

export interface Student {
  studentId: string;
  displayName: string;
  connectionId?: string;
  connectedAt: string;
  inputMode: string;
  confidenceLevel?: 'none' | 'red' | 'amber' | 'green';
  isLocked?: boolean;
  hasAnswered?: boolean;
  isConnected?: boolean;
}

export interface Shape {
  shapeId: string;
  studentId: string;
  type: 'line' | 'rectangle' | 'circle' | 'arrow' | 'axesL' | 'axesCross';
  points: StrokePoint[];
  color: string;
  lineWidth: number;
  backgroundType?: BackgroundType;
  paperColor?: PaperColor;
  isComplete: boolean;
}

export type ShapeDrawn = Shape;

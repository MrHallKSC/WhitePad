import { useCallback, useEffect, useRef, useState } from 'react';
import type { HubConnection } from '@microsoft/signalr';
import { HubEvents, HubMethods } from '../../shared/constants/hubContract';
import type {
  BoardAspectChanged, BoardCleared, ShapeDrawn, SpotlightChanged, StrokeBatch, StrokeUndone, StudentInputModeChanged, TextUpdate,
} from '../../shared/types/messages';
import {
  applyAspectToBoard, applyClearToBoard, applyInputModeToBoard, applyShapeToBoard, applyStrokeBatchToBoard, applyTextToBoard,
  applyUndoToBoard, emptyTeacherBoard, TeacherBoardState,
} from '../../teacher/teacherBoardState';

export interface Spotlight {
  studentId: string;
  /** Only when the teacher chose to show the name. */
  displayName: string | null;
  /** The shown board's shape, if known. */
  boardAspect?: number | null;
}

export function spotlightFrom(message: SpotlightChanged | null | undefined): Spotlight | null {
  return message?.studentId
    ? { studentId: message.studentId, displayName: message.displayName ?? null, boardAspect: message.boardAspect ?? null }
    : null;
}

/**
 * Spotlight: the board the teacher is showing on every student's screen. The
 * server forwards that student's board messages while it is shown; this builds
 * the board from them, as the teacher's tiles do. On (re)joining during a
 * spotlight it asks for a fresh copy (the student replays their board).
 */
export function useSpotlight(
  connection: HubConnection,
  initialSpotlight: Spotlight | null,
  ownStudentId: string,
  sessionVersion: number,
) {
  const [spotlight, setSpotlight] = useState<Spotlight | null>(initialSpotlight);
  const [board, setBoard] = useState<TeacherBoardState>(emptyTeacherBoard);
  // Read by the message handlers, so a replay arriving before the next render isn't dropped.
  const spotlightIdRef = useRef<string | null>(initialSpotlight?.studentId ?? null);

  const show = useCallback((next: Spotlight | null) => {
    const id = next?.studentId ?? null;
    if (id !== spotlightIdRef.current) setBoard(applyAspectToBoard(emptyTeacherBoard(), next?.boardAspect));
    else setBoard(b => applyAspectToBoard(b, next?.boardAspect));
    spotlightIdRef.current = id;
    setSpotlight(next);
  }, []);

  useEffect(() => {
    const update = (studentId: string, change: (board: TeacherBoardState) => TeacherBoardState) => {
      if (studentId && studentId === spotlightIdRef.current) setBoard(change);
    };
    const onSpotlight = (message: SpotlightChanged) => show(spotlightFrom(message));
    const onStroke = (batch: StrokeBatch) => update(batch.studentId, b => applyStrokeBatchToBoard(b, batch));
    const onShape = (shape: ShapeDrawn) => update(shape.studentId, b => applyShapeToBoard(b, shape));
    const onUndo = (message: StrokeUndone) => update(message.studentId, b => applyUndoToBoard(b, message));
    const onClear = (message: BoardCleared) => update(message.studentId, b => applyClearToBoard(b, message));
    const onText = (message: TextUpdate) => update(message.studentId, b => applyTextToBoard(b, message.text ?? ''));
    const onMode = (message: StudentInputModeChanged) =>
      update(message.studentId, b => applyInputModeToBoard(b, message.inputMode));
    const onAspect = (message: BoardAspectChanged) =>
      update(message.studentId, b => applyAspectToBoard(b, message.aspect));

    connection.on(HubEvents.SpotlightChanged, onSpotlight);
    connection.on(HubEvents.ReceiveStrokeBatch, onStroke);
    connection.on(HubEvents.ReceiveShape, onShape);
    connection.on(HubEvents.StrokeUndone, onUndo);
    connection.on(HubEvents.BoardCleared, onClear);
    connection.on(HubEvents.ReceiveText, onText);
    connection.on(HubEvents.StudentInputModeChanged, onMode);
    connection.on(HubEvents.BoardAspectChanged, onAspect);
    return () => {
      connection.off(HubEvents.SpotlightChanged, onSpotlight);
      connection.off(HubEvents.ReceiveStrokeBatch, onStroke);
      connection.off(HubEvents.ReceiveShape, onShape);
      connection.off(HubEvents.StrokeUndone, onUndo);
      connection.off(HubEvents.BoardCleared, onClear);
      connection.off(HubEvents.ReceiveText, onText);
      connection.off(HubEvents.StudentInputModeChanged, onMode);
      connection.off(HubEvents.BoardAspectChanged, onAspect);
    };
  }, [connection, show]);

  // The session was (re)confirmed: take the server's spotlight, and fetch the
  // board if it is someone else's (messages sent while offline were lost).
  useEffect(() => {
    show(initialSpotlight);
    if (initialSpotlight && initialSpotlight.studentId !== ownStudentId) {
      connection.invoke(HubMethods.RequestSpotlightBoard).catch(err => {
        console.error('Failed to ask for the board on screen:', err);
      });
    }
  }, [connection, initialSpotlight, ownStudentId, sessionVersion, show]);

  return { spotlight, board };
}

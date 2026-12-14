import { useEffect, useRef, useState } from 'react';
import type { SpotlightChanged } from '../../shared/types/messages';
import { PENS_UP, pensDownFromMessage, type PensDownState } from '../../shared/pensDown';
import { HubConnection } from '@microsoft/signalr';
import { ConnectionStatus, createSignalRConnection } from '../../services/signalr';
import {
  ParticipantJoined,
  ParticipantLeft,
  ParticipantConnectionChanged,
  Student,
  ConfidenceChanged,
  StudentLocked,
  AnsweredChanged,
  StrokeBatch,
  StrokeUndone,
  BoardCleared,
  ShapeDrawn,
  QuestionChanged,
  TextUpdate,
  StudentInputModeChanged,
  BoardAspectChanged,
  RoomFrozen,
} from '../../shared/types/messages';
import { HubEvents, HubMethods } from '../../shared/constants/hubContract';
import { readTeacherToken } from '../teacherTokenStore';
import { hubErrorMessage } from '../staffCode';
import {
  applyClearToBoard,
  applyAspectToBoard,
  applyInputModeToBoard,
  applyShapeToBoard,
  applyTextToBoard,
  applyStrokeBatchesToBoard,
  applyUndoToBoard,
  emptyTeacherBoard,
  TeacherBoardStates,
  updateStudentBoard,
} from '../teacherBoardState';

type TeacherRoomConnectionState = {
  connection: HubConnection | null;
  students: Student[];
  boards: TeacherBoardStates;
  error: string | null;
  status: ConnectionStatus;
  // Latest question from the server. Tracked here (always subscribed) because
  // the server sends it once on join, possibly before ViewerMode is mounted.
  currentQuestion: string | null;
  /** The picture on every student's board with the question, if any. */
  currentPictureId: string | null;
  /** Pens down, with the countdown if one is running. */
  pensDown: PensDownState;
  /** The board shown on every student's screen, if any. */
  spotlight: SpotlightChanged | null;
};

export function useTeacherRoomConnection(roomId: string): TeacherRoomConnectionState {
  const [connection, setConnection] = useState<HubConnection | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [boards, setBoards] = useState<TeacherBoardStates>({});
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [currentQuestion, setCurrentQuestion] = useState<string | null>(null);
  const [currentPictureId, setCurrentPictureId] = useState<string | null>(null);
  const [pensDown, setPensDown] = useState<PensDownState>(PENS_UP);
  const [spotlight, setSpotlight] = useState<SpotlightChanged | null>(null);
  const connectionRef = useRef<HubConnection | null>(null);

  useEffect(() => {
    let isDisposed = false;
    const conn = createSignalRConnection('/hub/whiteboard');
    setStudents([]);
    setBoards({});
    setConnection(null);
    setError(null);
    setStatus('connecting');
    setCurrentQuestion(null);
    setCurrentPictureId(null);
    setPensDown(PENS_UP);
    setSpotlight(null);

    conn.on(HubEvents.RoomFrozen, (message: RoomFrozen) => {
      setPensDown(pensDownFromMessage(message));
    });

    conn.on(HubEvents.SpotlightChanged, (message: SpotlightChanged) => {
      setSpotlight(message.studentId ? message : null);
    });

    conn.on(HubEvents.QuestionChanged, (message: QuestionChanged) => {
      setCurrentQuestion(message.question ?? null);
      setCurrentPictureId(message.pictureId ?? null);
    });

    // While re-joining after a reconnect, collects the students the server
    // still has so anyone who left while we were offline can be dropped.
    let rejoinStudentIds: Set<string> | null = null;

    // Boards are left untouched here: a returning student replays their board
    // (starting with a clear), so wiping it would only cause a blank flash.
    conn.on(HubEvents.ParticipantJoined, (data: ParticipantJoined) => {
      rejoinStudentIds?.add(data.studentId);
      const student: Student = {
        studentId: data.studentId,
        displayName: data.displayName,
        connectedAt: data.connectedAt,
        inputMode: data.inputMode,
        isLocked: data.isLocked ?? false,
        hasAnswered: data.hasAnswered ?? false,
        confidenceLevel: data.confidenceLevel ?? 'none',
        isConnected: data.isConnected ?? true,
      };
      setBoards(prev => updateStudentBoard(prev, data.studentId, board =>
        applyAspectToBoard(applyInputModeToBoard(board, data.inputMode), data.boardAspect)));
      // Update in place so a reconnecting student's tile doesn't jump to the end.
      setStudents(prev => (
        prev.some(existing => existing.studentId === student.studentId)
          ? prev.map(existing => (existing.studentId === student.studentId ? student : existing))
          : [...prev, student]
      ));
    });

    conn.on(HubEvents.ParticipantConnectionChanged, (message: ParticipantConnectionChanged) => {
      setStudents(prev =>
        prev.map(s =>
          s.studentId === message.studentId
            ? { ...s, isConnected: message.isConnected }
            : s
        )
      );
    });

    // Coalesce high-frequency ReceiveStrokeBatch messages into at most one React
    // state commit per animation frame, while flushing immediately before
    // structural board events (undo, clear, shape, leave, reconnect) so order is
    // strictly preserved.
    let pendingBatches = new Map<string, StrokeBatch[]>();
    let batchFlushRaf: number | null = null;

    const flushPendingBatches = () => {
      if (batchFlushRaf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(batchFlushRaf);
      }
      batchFlushRaf = null;
      if (pendingBatches.size === 0) return;
      const queued = pendingBatches;
      pendingBatches = new Map();
      setBoards(prev => {
        let next = prev;
        for (const [studentId, batches] of queued) {
          const current = next[studentId] ?? emptyTeacherBoard();
          const updated = applyStrokeBatchesToBoard(current, batches);
          if (updated !== current) {
            if (next === prev) next = { ...prev };
            next[studentId] = updated;
          }
        }
        return next;
      });
    };

    const scheduleBatchFlush = () => {
      if (batchFlushRaf !== null) return;
      if (typeof requestAnimationFrame !== 'function') {
        flushPendingBatches();
        return;
      }
      batchFlushRaf = requestAnimationFrame(() => {
        batchFlushRaf = null;
        flushPendingBatches();
      });
    };

    conn.on(HubEvents.ParticipantLeft, (data: ParticipantLeft) => {
      pendingBatches.delete(data.studentId);
      setStudents(prev => prev.filter(s => s.studentId !== data.studentId));
      setBoards(prev => {
        const { [data.studentId]: _removed, ...remaining } = prev;
        return remaining;
      });
    });

    conn.on(HubEvents.ReceiveStrokeBatch, (batch: StrokeBatch) => {
      const list = pendingBatches.get(batch.studentId);
      if (list) list.push(batch);
      else pendingBatches.set(batch.studentId, [batch]);
      scheduleBatchFlush();
    });

    conn.on(HubEvents.StrokeUndone, (message: StrokeUndone) => {
      flushPendingBatches();
      setBoards(prev => updateStudentBoard(
        prev,
        message.studentId,
        board => applyUndoToBoard(board, message)
      ));
    });

    conn.on(HubEvents.BoardCleared, (message: BoardCleared) => {
      pendingBatches.delete(message.studentId);
      setBoards(prev => updateStudentBoard(
        prev,
        message.studentId,
        board => applyClearToBoard(board, message)
      ));
    });

    conn.on(HubEvents.ReceiveShape, (shapeDrawn: ShapeDrawn) => {
      flushPendingBatches();
      setBoards(prev => updateStudentBoard(
        prev,
        shapeDrawn.studentId,
        board => applyShapeToBoard(board, shapeDrawn)
      ));
    });

    conn.on(HubEvents.ReceiveText, (update: TextUpdate) => {
      setBoards(prev => updateStudentBoard(prev, update.studentId, board => applyTextToBoard(board, update.text ?? '')));
    });

    conn.on(HubEvents.BoardAspectChanged, (message: BoardAspectChanged) => {
      setBoards(prev => updateStudentBoard(prev, message.studentId, board => applyAspectToBoard(board, message.aspect)));
    });

    conn.on(HubEvents.StudentInputModeChanged, (message: StudentInputModeChanged) => {
      setStudents(prev =>
        prev.map(s => (s.studentId === message.studentId ? { ...s, inputMode: message.inputMode } : s))
      );
      setBoards(prev => updateStudentBoard(prev, message.studentId, board => applyInputModeToBoard(board, message.inputMode)));
    });

    conn.on(HubEvents.ConfidenceChanged, (message: ConfidenceChanged) => {
      setStudents(prev =>
        prev.map(s =>
          s.studentId === message.studentId
            ? { ...s, confidenceLevel: message.confidenceLevel }
            : s
        )
      );
    });

    conn.on(HubEvents.StudentLocked, (message: StudentLocked) => {
      setStudents(prev =>
        prev.map(s =>
          s.studentId === message.studentId
            ? { ...s, isLocked: message.isLocked }
            : s
        )
      );
    });

    const handleAnsweredChanged = (message: AnsweredChanged) => {
      setStudents(prev =>
        prev.map(s =>
          s.studentId === message.studentId
            ? { ...s, hasAnswered: message.hasAnswered }
            : s
        )
      );
    };

    conn.on(HubEvents.AnsweredChanged, handleAnsweredChanged);
    // Safety: handle PascalCase event name as well.
    conn.on('AnsweredChanged', handleAnsweredChanged);

    conn.onreconnecting(() => {
      if (!isDisposed) setStatus('reconnecting');
    });
    conn.onclose(() => {
      if (!isDisposed) setStatus('disconnected');
    });

    // A reconnected socket has a new connection id, so the server no longer
    // treats it as this room's teacher. Join again; the server re-sends the
    // participant list and asks every student to replay their board.
    conn.onreconnected(async () => {
      if (isDisposed) return;
      const teacherToken = readTeacherToken(roomId);
      if (!teacherToken) {
        setError('This dashboard is no longer authorised. Create a new room.');
        return;
      }

      const seen = new Set<string>();
      rejoinStudentIds = seen;
      try {
        await conn.invoke(HubMethods.JoinRoomAsTeacher, roomId, teacherToken);
        if (isDisposed) return;
        // Every ParticipantJoined is delivered before the invocation completes.
        flushPendingBatches();
        setStudents(prev => prev.filter(s => seen.has(s.studentId)));
        setBoards(prev => Object.fromEntries(
          Object.entries(prev).filter(([studentId]) => seen.has(studentId))
        ));
        setStatus('connected');
      } catch (err) {
        console.error('Failed to rejoin room after reconnect:', err);
        if (!isDisposed) setError(hubErrorMessage(err) ?? 'Lost access to this room. It may have expired.');
      } finally {
        if (rejoinStudentIds === seen) rejoinStudentIds = null;
      }
    });

    const setupConnection = async () => {
      const teacherToken = readTeacherToken(roomId);
      if (!teacherToken) {
        console.error('No teacher token available for room', roomId);
        setError('This dashboard is no longer authorised. Create a new room.');
        return;
      }

      try {
        await conn.start();
        await conn.invoke(HubMethods.JoinRoomAsTeacher, roomId, teacherToken);

        if (isDisposed) {
          await conn.stop();
          return;
        }

        connectionRef.current = conn;
        setConnection(conn);
        setStatus('connected');
      } catch (err) {
        console.error('Failed to connect:', err);
        setError(hubErrorMessage(err) ?? 'Failed to connect to room');
      }
    };

    setupConnection();

    return () => {
      isDisposed = true;
      if (batchFlushRaf !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(batchFlushRaf);
        batchFlushRaf = null;
      }
      pendingBatches.clear();
      connectionRef.current = null;
      conn.stop();
    };
  }, [roomId]);

  return {
    connection,
    students,
    boards,
    error,
    status,
    currentQuestion,
    currentPictureId,
    pensDown,
    spotlight,
  };
}

import { useRef, useEffect, useLayoutEffect, useMemo, useState, useCallback } from 'react';
import { useSpotlight, type Spotlight } from './hooks/useSpotlight';
import BoardCanvas, { BoardPictureContext } from '../teacher/BoardCanvas';
import { formatCountdown, PENS_UP, pensDownFromMessage, usePensDownCountdown, type PensDownState } from '../shared/pensDown';
import { drawPicture, useBoardPicture } from '../shared/boardPicture';
import { fitBoard, isBoardAspect, nextBoardAspect } from '../shared/boardShape';
import { HubConnection, HubConnectionState } from '@microsoft/signalr';
import { StrokeBatcher } from '../shared/utils/strokeBatching';
import {
  StrokePoint, StrokeBatch, Shape, QuestionChanged, ConfidenceChanged, BackgroundType, PaperColor, InputMode, RoomFrozen, MAX_TEXT_LENGTH,
} from '../shared/types/messages';
import { renderShape } from '../shared/utils/shapeRenderer';
import { renderStroke } from '../shared/utils/strokeRenderer';
import { debugLog } from '../shared/utils/debugLog';
import { HubEvents, HubMethods } from '../shared/constants/hubContract';
import { canSaveSession } from '../shared/sessionStorage';
import Toolbar, { ToolType } from './Toolbar';
import { CheckIcon, HandIcon, LockIcon, SpotlightIcon } from './icons';
import { useStrokeHistory } from './hooks/useStrokeHistory';
import { useStudentLockState } from './hooks/useStudentLockState';
import { useLatest } from '../shared/hooks/useLatest';
import { isPaperColor, paperFor } from '../shared/paper';
import { useDrawingPrefs } from './drawingPrefs';
import {
  clearSavedBoard,
  loadBoard,
  saveBoard,
  strokeForSaving,
  strokeFromSaved,
  type SavedBoard,
  type SavedStroke,
} from './boardStore';

interface DrawingPageProps {
  storageId: string;
  signedIn: boolean;
  studentId: string;
  displayName: string;
  connection: HubConnection;
  initialIsLocked?: boolean;
  /** "Pens down" (and any countdown) when the session was (re)confirmed. */
  initialPensDown?: PensDownState;
  /** The board the teacher was showing to the class when the session was (re)confirmed. */
  initialSpotlight?: Spotlight | null;
  initialQuestion?: string | null;
  /** The teacher's picture behind the board, if any (shared/boardPicture.ts). */
  initialPictureId?: string | null;
  // Bumped by StudentApp each time the server (re)confirms this session.
  sessionVersion?: number;
}

interface StoredStroke {
  strokeId: string;
  batches: StrokeBatch[];
  color: string;
  lineWidth: number;
  isEraser: boolean;
  /** Flattened points cached once the stroke finishes (avoids repeated flatMap). */
  cachedPoints?: StrokePoint[];
}

function getStrokePoints(stroke: StoredStroke): StrokePoint[] {
  return stroke.cachedPoints ?? stroke.batches.flatMap(batch => batch.points);
}

const ERASER_COLOR_SENTINEL = '__WHITEPAD_ERASER__';
// Replayed strokes are re-chunked so one long stroke is a handful of messages
// (well under SignalR's 32KB default message cap) rather than one per 50ms batch,
// which keeps a full-board replay inside the per-minute rate limit.
const REPLAY_CHUNK_POINTS = 200;
// How long after a change the board is saved in the browser (also saved at once
// when the page is hidden or closed).
const SAVE_DELAY_MS = 400;
// How long after the pen lifts the dimmed tools come back.
const INK_FADE_RESTORE_MS = 700;
// A typed answer is sent this long after typing pauses.
const TEXT_SEND_DELAY_MS = 300;

/** The board kept in this browser for the room, ready to use as initial state. */
function restoreSavedBoard(storageId: string, studentId: string, question: string | null) {
  const saved = loadBoard(storageId);
  const strokes = new Map<string, StoredStroke>();
  const shapes = new Map<string, Shape>();
  for (const stroke of saved?.strokes ?? []) {
    strokes.set(stroke.strokeId, strokeFromSaved(stroke, studentId, REPLAY_CHUNK_POINTS));
  }
  for (const shape of saved?.shapes ?? []) {
    shapes.set(shape.shapeId, shape);
  }
  const known = (id: string) => strokes.has(id) || shapes.has(id);
  return {
    strokes,
    shapes,
    history: (saved?.history ?? []).filter(known),
    undone: (saved?.undone ?? []).filter(known),
    background: saved?.background ?? 'none',
    paperColor: isPaperColor(saved?.paperColor) ? saved.paperColor : 'white',
    color: saved?.color ?? '#000000',
    thickness: saved?.thickness ?? 2,
    tool: (saved?.tool ?? 'pen') as ToolType,
    confidence: saved?.confidence ?? 'none',
    // Only still answered if it's the same question.
    hasAnswered: !!saved?.answeredQuestion && saved.answeredQuestion === question,
    inputMode: (saved?.inputMode === 'type' ? 'type' : 'draw') as InputMode,
    text: typeof saved?.text === 'string' ? saved.text.slice(0, MAX_TEXT_LENGTH) : '',
    boardAspect: isBoardAspect(saved?.boardAspect) ? saved.boardAspect : null,
  };
}

function DrawingPage({
  studentId,
  connection,
  storageId,
  signedIn,
  initialIsLocked = false,
  initialPensDown = PENS_UP,
  initialSpotlight = null,
  initialQuestion = null,
  initialPictureId = null,
  sessionVersion = 0,
}: DrawingPageProps) {

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasWrapperRef = useRef<HTMLDivElement>(null);
  const backgroundCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasRectRef = useRef<DOMRect | null>(null);
  const eraserCursorRef = useRef<HTMLDivElement>(null);
  const batcherRef = useRef<StrokeBatcher | null>(null);
  const currentStrokeIdRef = useRef<string | null>(null);
  const isDrawingRef = useRef(false);
  // Device pixels per CSS pixel the canvases were last sized with: the canvases
  // are backed at full device resolution so ink is sharp on Retina iPads.
  const pixelRatioRef = useRef(1);
  // The stroke being drawn: its points and the next segment to draw (see strokeRenderer).
  const livePointsRef = useRef<StrokePoint[]>([]);
  const liveNextSegmentRef = useRef(0);
  const pointerDownInProgressRef = useRef(false); // Prevent re-entrancy
  const activePointerIdRef = useRef<number | null>(null);
  // The floating tools dim while the pen is on the page (see showInk/hideInk).
  const chromeRef = useRef<HTMLDivElement>(null);
  const inkTimerRef = useRef<number | null>(null);
  const [prefs, updatePrefs] = useDrawingPrefs();
  const fadeWhileDrawingRef = useLatest(prefs.fadeWhileDrawing);

  // The board saved in this browser, if any (a refresh or reopened tab).
  const [restored] = useState(() => restoreSavedBoard(storageId, studentId, initialQuestion));

  // Drawing state
  const [currentColor, setCurrentColor] = useState(restored.color);
  const [currentThickness, setCurrentThickness] = useState(restored.thickness);
  const [currentTool, setCurrentTool] = useState<ToolType>(restored.tool);
  const [currentBackground, setCurrentBackground] = useState<BackgroundType>(restored.background);
  const [currentPaperColor, setCurrentPaperColor] = useState<PaperColor>(restored.paperColor);
  const [confidenceLevel, setConfidenceLevel] = useState<'none' | 'red' | 'amber' | 'green'>(restored.confidence);
  const [currentQuestion, setCurrentQuestion] = useState<string | null>(initialQuestion);
  // The teacher's picture, behind this board's ink (on the background canvas,
  // so the eraser leaves it alone).
  const [pictureId, setPictureId] = useState<string | null>(initialPictureId);
  const picture = useBoardPicture(pictureId);
  const pictureRef = useLatest(picture);
  const [hasAnswered, setHasAnswered] = useState(restored.hasAnswered);
  // Drawing or typing the answer, and the typed answer.
  const [inputMode, setInputMode] = useState<InputMode>(restored.inputMode);
  const [text, setText] = useState(restored.text);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  // "Pens down": the whole room is frozen by the teacher, after a countdown
  // if the teacher has one on (students keep working while it runs).
  const [pensDown, setPensDown] = useState<PensDownState>(initialPensDown);
  const countdownSeconds = usePensDownCountdown(pensDown);
  const isFrozen = pensDown.isFrozen && countdownSeconds === 0;
  // Spotlight: a classmate's board (or this one) shown on every student's screen.
  const { spotlight, board: spotlightBoard } = useSpotlight(connection, initialSpotlight, studentId, sessionVersion);
  const isWatchingSpotlight = spotlight !== null && spotlight.studentId !== studentId;

  const {
    isLocked,
  } = useStudentLockState({
    connection,
    studentId,
    initialIsLocked,
    resetKey: sessionVersion,
  });

  // Locked (this student or everyone), pens down, or watching a classmate's
  // board on screen: no drawing or typing.
  const isClassroomLocked = isLocked || isFrozen || isWatchingSpotlight;

  // Undo/redo state
  const strokesRef = useRef<Map<string, StoredStroke>>(restored.strokes);
  const {
    strokeHistory,
    setStrokeHistory,
    strokeHistoryRef,
    undoneStrokes,
    setUndoneStrokes,
  } = useStrokeHistory(restored.history, restored.undone);
  const currentBackgroundRef = useLatest<BackgroundType>(currentBackground);
  const currentPaperColorRef = useLatest<PaperColor>(currentPaperColor);

  // The board's shape (shared/boardShape.ts): the screen's while the board is
  // empty, kept once there is ink, so rotating the iPad mid-answer fits the
  // board onto the new screen (with margins) instead of stretching it.
  const [boardArea, setBoardArea] = useState({ width: 0, height: 0 });
  const [boardAspect, setBoardAspect] = useState<number | null>(restored.boardAspect);
  const boardAspectRef = useLatest(boardAspect);
  const boardHasInk = strokeHistory.length > 0 || undoneStrokes.length > 0;

  useLayoutEffect(() => {
    const wrapper = canvasWrapperRef.current;
    if (!wrapper) return;
    const measure = () => {
      const width = wrapper.clientWidth;
      const height = wrapper.clientHeight;
      setBoardArea(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (boardArea.width <= 0 || boardArea.height <= 0) return;
    setBoardAspect(current => nextBoardAspect(current, boardArea.width / boardArea.height, boardHasInk));
  }, [boardArea, boardHasInk]);

  const boardRect = useMemo(() => {
    const aspect = boardAspect ?? (boardArea.height > 0 ? boardArea.width / boardArea.height : 1);
    return fitBoard(boardArea.width, boardArea.height, aspect);
  }, [boardArea, boardAspect]);
  const boardRectRef = useLatest(boardRect);
  const boardStyle = boardRect.width > 0
    ? { left: boardRect.left, top: boardRect.top, width: boardRect.width, height: boardRect.height }
    : undefined;

  // Tell the server (for the teacher's tile) when the shape changes, and
  // after every (re)join. Older servers don't know the method: ignored.
  useEffect(() => {
    if (boardAspect === null) return;
    const timer = window.setTimeout(() => {
      if (connection.state !== HubConnectionState.Connected) return;
      connection.invoke(HubMethods.SetBoardAspect, boardAspect)
        .catch(err => debugLog('DrawingPage', 'SetBoardAspect not sent', err));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [connection, boardAspect, sessionVersion]);

  // Shape state (ref-backed so dragging a shape never re-renders the page).
  const shapesRef = useRef<Map<string, Shape>>(restored.shapes);
  const shapeInProgressRef = useRef<Shape | null>(null);

  // Create refs for pointer handler dependencies to stabilize them
  const currentColorRef = useLatest(currentColor);
  const currentThicknessRef = useLatest(currentThickness);
  const currentToolRef = useLatest(currentTool);
  const currentBackgroundInputRef = useLatest(currentBackground);
  const currentPaperColorInputRef = useLatest(currentPaperColor);
  const isLockedRef = useLatest(isClassroomLocked);
  const inputModeRef = useLatest(inputMode);
  const textRef = useLatest(text);
  // The text the teacher last got: the restored text is sent with the board replay.
  const lastSentTextRef = useRef<string | null>(restored.text);
  const studentIdRef = useLatest(studentId);
  const connectionRef = useLatest(connection);
  const undoneStrokesRef = useLatest(undoneStrokes);
  const confidenceLevelRef = useLatest(confidenceLevel);
  const hasAnsweredRef = useLatest(hasAnswered);
  const currentQuestionRef = useLatest(currentQuestion);
  const pictureIdRef = useLatest(pictureId);

  // ---- Keeping the board in this browser (see boardStore.ts) ----
  // Set once the teacher removes this student: nothing more is saved.
  const boardDiscardedRef = useRef(false);

  const saveBoardNow = useCallback(() => {
    if (boardDiscardedRef.current) return;
    const ids = [...strokeHistoryRef.current, ...undoneStrokesRef.current];
    const strokes: SavedStroke[] = [];
    const shapes: Shape[] = [];
    for (const id of ids) {
      const stroke = strokesRef.current.get(id);
      const saved = stroke ? strokeForSaving(stroke) : null;
      if (saved) strokes.push(saved);
      const shape = shapesRef.current.get(id);
      if (shape) shapes.push(shape);
    }
    const kept = new Set([...strokes.map(s => s.strokeId), ...shapes.map(s => s.shapeId)]);
    const board: SavedBoard = {
      v: 1,
      savedAt: Date.now(),
      history: strokeHistoryRef.current.filter(id => kept.has(id)),
      undone: undoneStrokesRef.current.filter(id => kept.has(id)),
      strokes,
      shapes,
      background: currentBackgroundInputRef.current,
      paperColor: currentPaperColorInputRef.current,
      color: currentColorRef.current,
      thickness: currentThicknessRef.current,
      tool: currentToolRef.current,
      confidence: confidenceLevelRef.current,
      answeredQuestion: hasAnsweredRef.current ? currentQuestionRef.current : null,
      inputMode: inputModeRef.current,
      text: textRef.current,
      boardAspect: boardAspectRef.current ?? undefined,
    };
    if (canSaveSession()) saveBoard(storageId, board);
  }, [storageId]); // Uses refs only

  // Save shortly after anything on the board or toolbar changes.
  useEffect(() => {
    const timer = window.setTimeout(saveBoardNow, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [
    saveBoardNow, strokeHistory, undoneStrokes, currentBackground, currentPaperColor,
    currentColor, currentThickness, currentTool, confidenceLevel, hasAnswered, currentQuestion,
    inputMode, text, boardAspect,
  ]);

  // And at once when the page is hidden or closed (an iPad switching apps,
  // Safari discarding a background tab), since a timer may never fire then.
  useEffect(() => {
    const saveIfHidden = () => {
      if (document.visibilityState === 'hidden') saveBoardNow();
    };
    window.addEventListener('pagehide', saveBoardNow);
    document.addEventListener('visibilitychange', saveIfHidden);
    return () => {
      window.removeEventListener('pagehide', saveBoardNow);
      document.removeEventListener('visibilitychange', saveIfHidden);
    };
  }, [saveBoardNow]);

  // Removed by the teacher: forget the saved board.
  useEffect(() => {
    const handleKicked = () => {
      boardDiscardedRef.current = true;
      clearSavedBoard(storageId);
    };
    connection.on(HubEvents.Kicked, handleKicked);
    return () => {
      connection.off(HubEvents.Kicked, handleKicked);
    };
  }, [connection, storageId]);

  // Redraw background canvas when background (or the teacher's picture) changes
  useEffect(() => {
    renderBackgroundCanvas();
  }, [currentBackground, currentPaperColor, picture]);

  useEffect(() => {
    if (isLockedRef.current) return;

    connection.send(HubMethods.SendStrokeBatch, {
      studentId,
      strokeId: `${studentId}-background-${Date.now()}`,
      points: [],
      color: paperFor(currentPaperColor).fill,
      lineWidth: 0,
      backgroundType: currentBackground,
      paperColor: currentPaperColor,
      isEraser: false,
      isComplete: true,
    } satisfies StrokeBatch).catch(err => {
      console.error('Failed to send background update:', err);
    });
  }, [connection, currentBackground, currentPaperColor, studentId]);

  // Listen for teacher-initiated board clear
  useEffect(() => {
    const handleBoardCleared = (message: { studentId: string }) => {
      if (message.studentId === studentId) {
        // Clear local state
        strokesRef.current.clear();
        shapesRef.current.clear();
        shapeInProgressRef.current = null;
        clearPreviewCanvas();
        setStrokeHistory([]);
        setUndoneStrokes([]);
        // The teacher's clear wipes the typed answer too (their copy is already blank).
        setText('');
        lastSentTextRef.current = '';

        // Clear canvas
        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
          }
        }
      }
    };

    connection.on(HubEvents.BoardCleared, handleBoardCleared);

    return () => {
      connection.off(HubEvents.BoardCleared, handleBoardCleared);
    };
  }, [connection, studentId]);

  // "Pens down": follow the teacher, and re-apply the server's state when the
  // session is re-confirmed (messages sent while offline were lost).
  useEffect(() => {
    setPensDown(initialPensDown);
  }, [initialPensDown, sessionVersion]);

  useEffect(() => {
    const handleRoomFrozen = (message: RoomFrozen) => setPensDown(pensDownFromMessage(message));
    connection.on(HubEvents.RoomFrozen, handleRoomFrozen);
    return () => {
      connection.off(HubEvents.RoomFrozen, handleRoomFrozen);
    };
  }, [connection]);

  // Send the typed answer a moment after typing pauses (the whole text each time).
  useEffect(() => {
    if (text === lastSentTextRef.current) return;
    const timer = window.setTimeout(() => {
      const conn = connectionRef.current;
      // Offline: the replay after reconnecting sends it.
      if (conn.state !== HubConnectionState.Connected) return;
      lastSentTextRef.current = text;
      conn.invoke(HubMethods.SendText, text).catch(err => {
        console.error('Failed to send typed answer:', err);
        lastSentTextRef.current = null; // Try again on the next change.
      });
    }, TEXT_SEND_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, connectionRef]);

  const handleInputModeChange = useCallback((mode: InputMode) => {
    if (isLockedRef.current || mode === inputModeRef.current) return;
    setInputMode(mode);
    connectionRef.current.invoke(HubMethods.SetInputMode, mode).catch(err => {
      console.error('Failed to switch between drawing and typing:', err);
    });
  }, []); // Uses refs only

  // Focus the answer box when switching to typing.
  useEffect(() => {
    if (inputMode === 'type' && !isClassroomLocked) textAreaRef.current?.focus();
  }, [inputMode, isClassroomLocked]);

  // Re-apply the server's question whenever the session is re-confirmed, since
  // QuestionChanged messages sent while we were offline were lost.
  useEffect(() => {
    if (sessionVersion === 0) return;
    setCurrentQuestion(initialQuestion);
    setPictureId(initialPictureId);
  }, [initialQuestion, initialPictureId, sessionVersion]);

  // Resend the whole board to the teacher: clear their copy, then the paper,
  // every stroke and shape still in history, and any stroke being drawn now.
  // The server keeps no board state, so this is how a refreshed or reconnected
  // teacher (or a student who just reconnected) gets back in sync.
  const replayBoardToTeacher = useCallback(() => {
    const conn = connectionRef.current;
    if (conn.state !== HubConnectionState.Connected) return;

    const sid = studentIdRef.current;
    const logError = (err: unknown) => console.error('Failed to replay board:', err);
    const paperColor = currentPaperColorRef.current;

    conn.send(HubMethods.ClearBoard).catch(logError);
    conn.send(HubMethods.SendStrokeBatch, {
      studentId: sid,
      strokeId: `${sid}-background-${Date.now()}`,
      points: [],
      color: paperFor(paperColor).fill,
      lineWidth: 0,
      backgroundType: currentBackgroundRef.current,
      paperColor,
      isEraser: false,
      isComplete: true,
    } satisfies StrokeBatch).catch(logError);

    const inProgressId = currentStrokeIdRef.current;
    const ids = [...strokeHistoryRef.current];
    if (inProgressId && !ids.includes(inProgressId)) ids.push(inProgressId);

    ids.forEach(id => {
      const stroke = strokesRef.current.get(id);
      if (stroke) {
        const template = stroke.batches[0];
        if (!template) return; // Nothing flushed yet; the batcher will send it all.
        const points = getStrokePoints(stroke);
        for (let i = 0; i < points.length; i += REPLAY_CHUNK_POINTS) {
          const isLastChunk = i + REPLAY_CHUNK_POINTS >= points.length;
          conn.send(HubMethods.SendStrokeBatch, {
            ...template,
            studentId: sid,
            points: points.slice(i, i + REPLAY_CHUNK_POINTS),
            isComplete: isLastChunk && id !== inProgressId,
          } satisfies StrokeBatch).catch(logError);
        }
        return;
      }

      const shape = shapesRef.current.get(id);
      if (shape) {
        conn.send(HubMethods.SendShape, shape).catch(logError);
      }
    });

    // Confidence and answered too: after a refresh they come from the saved
    // board, and a student who had to rejoin starts blank on the server.
    if (confidenceLevelRef.current !== 'none') {
      conn.invoke(HubMethods.SetConfidence, confidenceLevelRef.current).catch(logError);
    }
    if (hasAnsweredRef.current) {
      conn.invoke(HubMethods.SetAnswered, true).catch(logError);
    }

    // Drawing or typing, and the typed answer (the clear above blanked the teacher's copy).
    conn.invoke(HubMethods.SetInputMode, inputModeRef.current).catch(logError);
    lastSentTextRef.current = textRef.current;
    if (textRef.current) {
      conn.invoke(HubMethods.SendText, textRef.current).catch(logError);
    }
  }, []); // Uses refs only

  // Replay when this page first gets a session and every time it is restored.
  useEffect(() => {
    replayBoardToTeacher();
  }, [connection, studentId, sessionVersion, replayBoardToTeacher]);

  // Replay when a teacher dashboard (re)joins and asks for it.
  useEffect(() => {
    connection.on(HubEvents.ResyncRequested, replayBoardToTeacher);
    return () => {
      connection.off(HubEvents.ResyncRequested, replayBoardToTeacher);
    };
  }, [connection, replayBoardToTeacher]);

  // Listen for teacher question updates
  useEffect(() => {
    const handleQuestionChanged = (message: QuestionChanged) => {
      // The same question and picture again keeps "Answered"; a new one, or
      // starting fresh, resets it.
      if (message.startFresh || message.question !== currentQuestionRef.current || (message.pictureId ?? null) !== pictureIdRef.current) {
        setHasAnswered(false);
      }
      setCurrentQuestion(message.question ?? null);
      setPictureId(message.pictureId ?? null);
    };
    // "Next question" puts everyone's confidence back to not set.
    const handleConfidenceChanged = (message: ConfidenceChanged) => {
      if (message.studentId === studentIdRef.current) setConfidenceLevel(message.confidenceLevel);
    };

    connection.on(HubEvents.QuestionChanged, handleQuestionChanged);
    connection.on(HubEvents.ConfidenceChanged, handleConfidenceChanged);
    return () => {
      connection.off(HubEvents.QuestionChanged, handleQuestionChanged);
      connection.off(HubEvents.ConfidenceChanged, handleConfidenceChanged);
    };
  }, [connection]);

  const handleAnsweredToggle = useCallback(() => {
    const nextValue = !hasAnswered;
    setHasAnswered(nextValue);
    connection.invoke(HubMethods.SetAnswered, nextValue).catch(err => {
      console.error('Failed to set answered state:', err);
    });
  }, [connection, hasAnswered]);

  // Manual resize handler that can be called when needed
  const handleCanvasResize = useRef(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Skip if currently drawing
    if (isDrawingRef.current) return;

    const rect = canvas.getBoundingClientRect();
    const currentHistory = strokeHistoryRef.current;

    const pixelRatio = window.devicePixelRatio || 1;
    const width = Math.round(rect.width * pixelRatio);
    const height = Math.round(rect.height * pixelRatio);

    // Only resize if dimensions actually changed
    if (canvas.width === width && canvas.height === height) {
      return;
    }
    pixelRatioRef.current = pixelRatio;
    canvas.width = width;
    canvas.height = height;
    canvasRectRef.current = canvas.getBoundingClientRect();

    const previewCanvas = previewCanvasRef.current;
    if (previewCanvas) {
      previewCanvas.width = width;
      previewCanvas.height = height;
    }

    // Also resize background canvas to match
    const backgroundCanvas = backgroundCanvasRef.current;
    if (backgroundCanvas) {
      backgroundCanvas.width = width;
      backgroundCanvas.height = height;
      // Redraw background on the background canvas
      const bgCtx = backgroundCanvas.getContext('2d');
      if (bgCtx) {
        drawBackground(
          bgCtx,
          backgroundCanvas.width,
          backgroundCanvas.height,
          currentBackgroundRef.current,
          currentPaperColorRef.current
        );
      }
    }

    // Get context and redraw manually using the ref
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    currentHistory.forEach(strokeId => {
      const stroke = strokesRef.current.get(strokeId);
      if (stroke) {
        drawStoredStroke(ctx, stroke, canvas);
        return;
      }

      const shape = shapesRef.current.get(strokeId);
      if (shape) {
        renderShape(ctx, shape, canvas.width, canvas.height, { lineWidthScale: pixelRatioRef.current });
        return;
      }

      debugLog('DrawingPage', 'Resize redraw skipped missing item', strokeId);
    });
  });

  // Initial setup and window resize handling
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let resizeTimeout: number | null = null;

    // Initial resize
    handleCanvasResize.current();

    // Handle actual window resize (browser window size change)
    const handleWindowResize = () => {
      if (resizeTimeout) {
        clearTimeout(resizeTimeout);
      }
      resizeTimeout = window.setTimeout(() => {
        handleCanvasResize.current();
      }, 150);
    };

    window.addEventListener('resize', handleWindowResize);

    return () => {
      window.removeEventListener('resize', handleWindowResize);
      if (resizeTimeout) {
        clearTimeout(resizeTimeout);
      }
    };
  }, []);

  // The board was fitted to a new size (rotated, resized, or an empty board
  // taking the screen's shape): match the canvases to it.
  useLayoutEffect(() => {
    handleCanvasResize.current();
  }, [boardRect.width, boardRect.height]);

  // Initialize canvas when the board lock state changes.
  useEffect(() => {
    if (!isLocked && canvasRef.current) {
      // Small delay to ensure canvas is rendered in DOM
      setTimeout(() => {
        handleCanvasResize.current();
      }, 50);
    }
  }, [isLocked]);

  const redrawCanvas = useCallback((strokeIds?: string[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Use provided strokeIds or current strokeHistory from ref
    const idsToRender = strokeIds !== undefined ? strokeIds : strokeHistoryRef.current;

    // Clear canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Redraw all strokes and shapes in history order
    idsToRender.forEach(id => {
      // Try to find as stroke first
      const stroke = strokesRef.current.get(id);
      if (stroke) {
        drawStoredStroke(ctx, stroke, canvas);
        return;
      }

      // Try to find as shape
      const shape = shapesRef.current.get(id);
      if (shape) {
        renderShape(ctx, shape, canvas.width, canvas.height, { lineWidthScale: pixelRatioRef.current });
        return;
      }
    });
  }, []); // No dependencies - uses refs for all data

  const drawBackground = (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    backgroundType: BackgroundType,
    paperColor: PaperColor
  ) => {
    const pixelRatio = pixelRatioRef.current;
    ctx.save();
    ctx.fillStyle = paperFor(paperColor).fill;
    ctx.fillRect(0, 0, width, height);

    if (backgroundType === 'none') {
      ctx.restore();
      if (pictureRef.current) drawPicture(ctx, pictureRef.current, width, height);
      return;
    }

    const markColor = { stroke: paperFor(paperColor).line, dot: paperFor(paperColor).dot };
    ctx.strokeStyle = markColor.stroke;
    ctx.lineWidth = 0.5 * pixelRatio;

    const spacing = 35 * pixelRatio; // ~35 CSS px, like notebook paper on iPad

    switch (backgroundType) {
      case 'dotted': {
        const radius = 1.5 * pixelRatio;
        ctx.fillStyle = markColor.dot;
        ctx.beginPath();
        for (let x = spacing; x < width; x += spacing) {
          for (let y = spacing; y < height; y += spacing) {
            ctx.moveTo(x + radius, y);
            ctx.arc(x, y, radius, 0, Math.PI * 2);
          }
        }
        ctx.fill();
        break;
      }

      case 'lined':
        ctx.beginPath();
        for (let y = spacing; y < height; y += spacing) {
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
        }
        ctx.stroke();
        break;

      case 'squares':
        ctx.beginPath();
        for (let x = spacing; x < width; x += spacing) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
        }
        for (let y = spacing; y < height; y += spacing) {
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
        }
        ctx.stroke();
        break;
    }

    ctx.restore();
    if (pictureRef.current) drawPicture(ctx, pictureRef.current, width, height);
  };

  // Render background on separate background canvas
  const renderBackgroundCanvas = () => {
    const canvas = backgroundCanvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Clear the background canvas
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw the background pattern
    drawBackground(ctx, canvas.width, canvas.height, currentBackground, currentPaperColor);
  };

  const getNormalizedPoint = (clientX: number, clientY: number, pressure: number, rect?: DOMRect): StrokePoint => {
    const bounds = rect ?? canvasRectRef.current ?? canvasRef.current!.getBoundingClientRect();

    return {
      x: (clientX - bounds.left) / bounds.width,
      y: (clientY - bounds.top) / bounds.height,
      pressure,
    };
  };

  const clearPreviewCanvas = () => {
    const preview = previewCanvasRef.current;
    const pCtx = preview?.getContext('2d');
    if (preview && pCtx) pCtx.clearRect(0, 0, preview.width, preview.height);
  };

  const drawStoredStroke = (ctx: CanvasRenderingContext2D, stroke: StoredStroke, canvas: HTMLCanvasElement) => {
    renderStroke(
      ctx,
      getStrokePoints(stroke),
      { color: stroke.color, lineWidth: stroke.lineWidth, isEraser: stroke.isEraser },
      canvas.width,
      canvas.height,
      { lineWidthScale: pixelRatioRef.current }
    );
  };

  /** Draws the newly finished part of the stroke in progress. */
  const drawLiveStroke = (isComplete: boolean) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const isEraser = currentToolRef.current === 'eraser';
    liveNextSegmentRef.current = renderStroke(
      ctx,
      livePointsRef.current,
      { color: currentColorRef.current, lineWidth: currentThicknessRef.current, isEraser },
      canvas.width,
      canvas.height,
      { lineWidthScale: pixelRatioRef.current, fromSegment: liveNextSegmentRef.current, isComplete }
    );
  };

  // Dim the tools while drawing, so the page has the student's attention, and
  // bring them back shortly after the pen lifts. Done on the DOM, not in React
  // state, so starting a stroke doesn't re-render the page.
  const inkDown = () => {
    if (inkTimerRef.current !== null) {
      window.clearTimeout(inkTimerRef.current);
      inkTimerRef.current = null;
    }
    if (fadeWhileDrawingRef.current) chromeRef.current?.classList.add('inking');
  };

  const inkUp = () => {
    if (inkTimerRef.current !== null) window.clearTimeout(inkTimerRef.current);
    inkTimerRef.current = window.setTimeout(() => {
      inkTimerRef.current = null;
      chromeRef.current?.classList.remove('inking');
    }, INK_FADE_RESTORE_MS);
  };

  const isAllowedInputPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'pen') return true;
    if (e.pointerType === 'touch') return e.isPrimary;
    if (e.pointerType === 'mouse') return e.button === 0;
    return false;
  };

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    // Prevent re-entrancy - if we're already processing a pointer down, ignore this one
    if (pointerDownInProgressRef.current) {
      return;
    }

    pointerDownInProgressRef.current = true;

    if (isLockedRef.current) {
      pointerDownInProgressRef.current = false;
      return; // Prevent drawing when locked
    }

    if (!isAllowedInputPointer(e)) {
      pointerDownInProgressRef.current = false;
      return;
    }

    // Palm/multi-touch rejection: keep a single active pointer.
    if (activePointerIdRef.current !== null) {
      e.preventDefault();
      pointerDownInProgressRef.current = false;
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) {
      pointerDownInProgressRef.current = false;
      return;
    }

    activePointerIdRef.current = e.pointerId;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    inkDown();

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      activePointerIdRef.current = null;
      pointerDownInProgressRef.current = false;
      return;
    }

    const rect = canvas.getBoundingClientRect();
    canvasRectRef.current = rect;
    const pressure = e.pressure || 0.5;
    const point = getNormalizedPoint(e.clientX, e.clientY, pressure, rect);

    const tool = currentToolRef.current;
    const color = currentColorRef.current;
    const thickness = currentThicknessRef.current;
    const isEraser = tool === 'eraser';
    const backgroundType = currentBackgroundInputRef.current;
    const paperColor = currentPaperColorInputRef.current;
    const sid = studentIdRef.current;
    const conn = connectionRef.current;

    // Handle shape tools
    if (tool === 'line' || tool === 'rectangle' || tool === 'circle' || tool === 'arrow' || tool === 'axesL' || tool === 'axesCross') {
      const shapeId = `${sid}-shape-${Date.now()}`;
      const newShape: Shape = {
        shapeId,
        studentId: sid,
        type: tool,
        points: [point],
        color: color,
        lineWidth: thickness,
        backgroundType,
        paperColor,
        isComplete: false,
      };
      shapeInProgressRef.current = newShape;
      pointerDownInProgressRef.current = false;
      return;
    }

    const strokeId = `${sid}-${isEraser ? 'eraser' : 'stroke'}-${Date.now()}`;
    currentStrokeIdRef.current = strokeId; // Store for later use in pointerUp

    // Store stroke for undo/redo
    const newStroke: StoredStroke = {
      strokeId,
      batches: [],
      color: isEraser ? ERASER_COLOR_SENTINEL : color,
      lineWidth: thickness,
      isEraser,
    };
    strokesRef.current.set(strokeId, newStroke);

    // DON'T update state during pointer down - defer to pointer up
    // This prevents re-renders during active pointer interaction
    // setStrokeHistory(prev => [...prev, strokeId]);
    // setUndoneStrokes([]); // Clear redo stack when new stroke is made

    batcherRef.current = new StrokeBatcher(strokeId, (batch) => {
      // Add color and lineWidth to the batch
      const batchWithStyle: StrokeBatch = {
        studentId: sid,
        strokeId: batch.strokeId || strokeId,
        points: batch.points || [],
        isComplete: batch.isComplete || false,
        color: isEraser ? ERASER_COLOR_SENTINEL : color,
        lineWidth: isEraser ? -thickness : thickness,
        backgroundType,
        paperColor,
        isEraser,
      };

      // Store batch locally
      const stroke = strokesRef.current.get(strokeId);
      if (stroke) {
        stroke.batches.push(batchWithStyle);
      }

      // Send to server (fire-and-forget: avoids a server completion frame per 50ms batch).
      conn.send(HubMethods.SendStrokeBatch, batchWithStyle).catch(err => {
        console.error('Failed to send stroke batch:', err);
      });
    });

    batcherRef.current.addPoint(point);
    isDrawingRef.current = true;
    livePointsRef.current = [point];
    liveNextSegmentRef.current = 0;
    drawLiveStroke(false);

    pointerDownInProgressRef.current = false;
  }, []); // Empty deps - uses refs for all values

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isLockedRef.current) return; // Prevent interaction when locked

    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvasRectRef.current ?? (canvasRectRef.current = canvas.getBoundingClientRect());

    if (currentToolRef.current === 'eraser') {
      const cursorEl = eraserCursorRef.current;
      if (cursorEl) {
        const x = e.clientX - rect.left + boardRectRef.current.left;
        const y = e.clientY - rect.top + boardRectRef.current.top;
        cursorEl.style.display = 'block';
        cursorEl.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
      }
    }

    if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) {
      return;
    }

    e.preventDefault();

    const pressure = e.pressure || 0.5;
    const point = getNormalizedPoint(e.clientX, e.clientY, pressure, rect);

    // Handle shape preview on the lightweight preview canvas (O(1), no history redraw).
    const activeShape = shapeInProgressRef.current;
    if (activeShape) {
      const updatedShape: Shape = {
        ...activeShape,
        points: [activeShape.points[0], point],
      };
      shapeInProgressRef.current = updatedShape;

      const preview = previewCanvasRef.current;
      const pCtx = preview?.getContext('2d');
      if (preview && pCtx) {
        pCtx.clearRect(0, 0, preview.width, preview.height);
        renderShape(pCtx, updatedShape, preview.width, preview.height, {
          isDashed: true,
          lineWidthScale: pixelRatioRef.current,
        });
      }
      return;
    }

    if (!batcherRef.current) return;

    batcherRef.current.addPoint(point);
    livePointsRef.current.push(point);
    drawLiveStroke(false);
  }, []); // Empty deps - uses refs only

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) {
      return;
    }

    e.preventDefault();
    if (canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    // Handle shape completion
    const activeShape = shapeInProgressRef.current;
    if (activeShape) {
      const rect = canvasRectRef.current ?? canvas.getBoundingClientRect();
      const pressure = e.pressure || 0.5;
      const point = getNormalizedPoint(e.clientX, e.clientY, pressure, rect);

      const completedShape: Shape = {
        ...activeShape,
        points: [activeShape.points[0], point],
        isComplete: true,
      };

      // Store in shapes
      shapesRef.current.set(completedShape.shapeId, completedShape);

      // Add to history for undo/redo
      setStrokeHistory(prev => [...prev, completedShape.shapeId]);
      setUndoneStrokes([]); // Clear redo stack

      // Send to server
      connectionRef.current.send(HubMethods.SendShape, completedShape).catch(err => {
        console.error('Failed to send shape:', err);
      });

      shapeInProgressRef.current = null;
      clearPreviewCanvas();

      // Commit the finished shape directly onto the main ink canvas (O(1)).
      const ctx = canvas.getContext('2d');
      if (ctx) {
        renderShape(ctx, completedShape, canvas.width, canvas.height, { lineWidthScale: pixelRatioRef.current });
      }

      activePointerIdRef.current = null;
      pointerDownInProgressRef.current = false;
      isDrawingRef.current = false;
      inkUp();
      return;
    }

    if (batcherRef.current) {
      batcherRef.current.flush(true);
      batcherRef.current = null;
      drawLiveStroke(true); // The last bit of the stroke (or the dot for a tap).
      livePointsRef.current = [];
    }

    // Update state AFTER pointer up to avoid re-renders during active pointer interaction
    if (currentStrokeIdRef.current) {
      const completedStrokeId = currentStrokeIdRef.current; // Capture value before clearing
      currentStrokeIdRef.current = null; // Clear immediately to prevent double-add
      const completedStroke = strokesRef.current.get(completedStrokeId);
      if (completedStroke) {
        completedStroke.cachedPoints = completedStroke.batches.flatMap(b => b.points);
      }
      setStrokeHistory(prev => [...prev, completedStrokeId]);
      setUndoneStrokes([]); // Clear redo stack
    }

    activePointerIdRef.current = null;
    pointerDownInProgressRef.current = false;
    isDrawingRef.current = false;
    inkUp();
  }, []); // Empty deps - uses refs only

  // Toolbar event handlers
  const handleColorChange = useCallback((color: string) => {
    setCurrentColor(color);
    setCurrentTool(prev => prev === 'eraser' ? 'pen' : prev);
  }, []);

  const handleThicknessChange = useCallback((thickness: number) => {
    setCurrentThickness(thickness);
  }, []);

  const handleToolChange = useCallback((tool: ToolType) => {
    setCurrentTool(tool);
  }, []);

  const handleConfidenceChange = useCallback((level: 'none' | 'red' | 'amber' | 'green') => {
    if (isLockedRef.current) return;

    setConfidenceLevel(level);
    connection.invoke(HubMethods.SetConfidence, level).catch(err => {
      console.error('Failed to set confidence:', err);
    });
  }, [connection]);

  const handleUndo = useCallback(() => {
    if (isLockedRef.current) return;
    if (strokeHistory.length === 0) return;

    const lastStrokeId = strokeHistory[strokeHistory.length - 1];
    const newHistory = strokeHistory.slice(0, -1);

    setStrokeHistory(newHistory);
    setUndoneStrokes(prev => [...prev, lastStrokeId]);

    // Redraw with the new history immediately
    redrawCanvas(newHistory);

    // Notify server so teacher view updates
    connection.invoke(HubMethods.UndoStroke, lastStrokeId).catch(err => {
      console.error('Failed to send undo:', err);
    });
  }, [strokeHistory, connection]);

  const handleRedo = useCallback(() => {
    if (isLockedRef.current) return;
    if (undoneStrokes.length === 0) return;

    const strokeToRedo = undoneStrokes[undoneStrokes.length - 1];
    const newHistory = [...strokeHistory, strokeToRedo];

    setUndoneStrokes(prev => prev.slice(0, -1));
    setStrokeHistory(newHistory);

    // Redraw with the new history immediately
    redrawCanvas(newHistory);

    const restoredStroke = strokesRef.current.get(strokeToRedo);
    if (restoredStroke) {
      restoredStroke.batches.forEach(batch => {
        connection.send(HubMethods.SendStrokeBatch, batch).catch(err => {
          console.error('Failed to resend redone stroke batch:', err);
        });
      });
      return;
    }

    const restoredShape = shapesRef.current.get(strokeToRedo);
    if (restoredShape) {
      connection.send(HubMethods.SendShape, restoredShape).catch(err => {
        console.error('Failed to resend redone shape:', err);
      });
    }
  }, [undoneStrokes, strokeHistory, connection, redrawCanvas]);

  const handleClear = useCallback(() => {
    if (isLockedRef.current) return;

    // Typing: Clear empties the typed answer only.
    if (inputModeRef.current === 'type') {
      setText('');
      lastSentTextRef.current = '';
      connection.invoke(HubMethods.SendText, '').catch(err => {
        console.error('Failed to clear typed answer:', err);
      });
      return;
    }

    strokesRef.current.clear();
    shapesRef.current.clear();
    shapeInProgressRef.current = null;
    clearPreviewCanvas();
    setStrokeHistory([]);
    setUndoneStrokes([]);

    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }

    // Notify server so teacher view updates. The teacher's clear also blanks
    // the typed answer, which is kept here, so send it again.
    connection.invoke(HubMethods.ClearBoard).catch(err => {
      console.error('Failed to send clear:', err);
    });
    if (textRef.current) {
      lastSentTextRef.current = textRef.current;
      connection.invoke(HubMethods.SendText, textRef.current).catch(err => {
        console.error('Failed to resend typed answer:', err);
      });
    }
  }, [connection]);

  const handleMouseEnter = useCallback(() => {
    const canvas = canvasRef.current;
    if (canvas) canvasRectRef.current = canvas.getBoundingClientRect();
  }, []);

  const handleMouseLeave = useCallback(() => {
    if (eraserCursorRef.current) eraserCursorRef.current.style.display = 'none';
  }, []);

  // Never leave the tools hidden or a stale preview/cursor on screen when locked.
  useEffect(() => {
    if (isClassroomLocked || !prefs.fadeWhileDrawing) chromeRef.current?.classList.remove('inking');
    if (isClassroomLocked) {
      shapeInProgressRef.current = null;
      clearPreviewCanvas();
      if (eraserCursorRef.current) eraserCursorRef.current.style.display = 'none';
    }
  }, [isClassroomLocked, prefs.fadeWhileDrawing]);

  useEffect(() => () => {
    if (inkTimerRef.current !== null) window.clearTimeout(inkTimerRef.current);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Typing has the text box's own undo.
      if (isLockedRef.current || inputModeRef.current === 'type') return;

      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
        } else if (e.key === 'y' || (e.key === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  // Track isLocked changes
  useEffect(() => {
    debugLog('DrawingPage', 'isLocked changed', isLocked);
  }, [isLocked]);

  return (
    <div
      ref={chromeRef}
      className={`drawing-container ${isClassroomLocked ? 'drawing-locked' : ''} ${prefs.leftHanded ? 'left-handed' : ''}`}
    >
      <Toolbar
        signedIn={signedIn}
        prefs={prefs}
        onPrefsChange={updatePrefs}
        currentColor={currentColor}
        currentThickness={currentThickness}
        currentTool={currentTool}
        currentConfidence={confidenceLevel}
        currentBackground={currentBackground}
        currentPaperColor={currentPaperColor}
        onColorChange={handleColorChange}
        onThicknessChange={handleThicknessChange}
        onToolChange={handleToolChange}
        onConfidenceChange={handleConfidenceChange}
        onBackgroundChange={setCurrentBackground}
        onPaperColorChange={setCurrentPaperColor}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onClear={handleClear}
        canUndo={strokeHistory.length > 0}
        canRedo={undoneStrokes.length > 0}
        inputMode={inputMode}
        onInputModeChange={handleInputModeChange}
        canClear={inputMode === 'type' ? text.length > 0 : strokeHistory.length > 0}
      />
      <div className="canvas-wrapper" ref={canvasWrapperRef}>
        {currentQuestion && currentQuestion.trim().length > 0 && (
          <div className="question-banner">
            <div className="question-banner-text">{currentQuestion}</div>
            <button
              type="button"
              className={`question-answered-btn ${hasAnswered ? 'answered' : 'not-answered'}`}
              onClick={handleAnsweredToggle}
              aria-pressed={hasAnswered}
            >
              {hasAnswered ? <CheckIcon size={16} /> : null}
              {hasAnswered ? 'Answered' : 'Answer'}
            </button>
          </div>
        )}
        <canvas
          ref={backgroundCanvasRef}
          className="background-canvas"
          style={boardStyle}
        />
        <canvas
          ref={canvasRef}
          className={`drawing-canvas ${currentTool === 'eraser' ? 'erasing' : ''}`}
          style={boardStyle}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        />
        <canvas
          ref={previewCanvasRef}
          className="preview-canvas"
          style={boardStyle}
        />
        {currentTool === 'eraser' && (
          <div
            ref={eraserCursorRef}
            className="eraser-cursor"
            style={{
              display: 'none',
              left: 0,
              top: 0,
              width: `${currentThickness * 2}px`,
              height: `${currentThickness * 2}px`,
            }}
          />
        )}
        {inputMode === 'type' && (
          <textarea
            ref={textAreaRef}
            className={`type-area ${currentQuestion?.trim() ? 'with-question' : ''}`}
            style={{ backgroundColor: paperFor(currentPaperColor).fill }}
            value={text}
            onChange={event => setText(event.target.value.slice(0, MAX_TEXT_LENGTH))}
            readOnly={isClassroomLocked}
            maxLength={MAX_TEXT_LENGTH}
            placeholder="Type your answer"
            aria-label="Your answer"
            spellCheck
          />
        )}
        {spotlight && spotlight.studentId === studentId && (
          <div className="spotlight-own" role="status">
            <SpotlightIcon size={18} />
            <span>Your board is on everyone's screen</span>
          </div>
        )}
        {isWatchingSpotlight && (
          <div className="spotlight-overlay" role="dialog" aria-modal="true" aria-label="Board shown by your teacher">
            <p className="spotlight-title">
              <SpotlightIcon size={22} />
              <span>{spotlight.displayName ? `${spotlight.displayName}'s answer` : 'Look at this answer'}</span>
            </p>
            <BoardPictureContext.Provider value={picture}>
              <BoardCanvas board={spotlightBoard} className="spotlight-board" />
            </BoardPictureContext.Provider>
          </div>
        )}
        {pensDown.isFrozen && countdownSeconds > 0 && (
          <div className="freeze-countdown" role="status" aria-label={`Pens down in ${formatCountdown(countdownSeconds)}`}>
            <div className={`freeze-countdown-message ${countdownSeconds > 60 ? 'is-long' : ''}`}>
              <span className="freeze-countdown-number" aria-hidden="true">{formatCountdown(countdownSeconds)}</span>
              <span className="freeze-countdown-text">
                {countdownSeconds > 60 ? (
                  <>
                    <strong>Time left</strong>
                    <span>Pens down when it ends</span>
                  </>
                ) : (
                  <>
                    <strong>Pens down soon</strong>
                    <span>Finish your answer</span>
                  </>
                )}
              </span>
            </div>
          </div>
        )}
        {isFrozen ? (
          <div className="frozen-overlay" role="status">
            <div className="frozen-message">
              <HandIcon size={30} />
              <strong>Pens down</strong>
              <span>Eyes on your teacher</span>
            </div>
          </div>
        ) : isLocked && (
          <div className="locked-overlay">
            <div className="locked-message">
              <LockIcon size={20} />
              <span className="lock-text">
                {inputMode === 'type' ? 'Typing is locked by your teacher' : 'Drawing is locked by your teacher'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default DrawingPage;

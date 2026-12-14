import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { BoardPictureImage, BoardRenderCursor, renderBoardIncremental } from './boardRender';
import { EMPTY_TEACHER_BOARD, TeacherBoardState } from './teacherBoardState';

/** The room's picture (behind every board's ink): set once for a whole grid of boards. */
export const BoardPictureContext = createContext<BoardPictureImage>(null);

interface BoardCanvasProps {
  board?: TeacherBoardState;
  className?: string;
}

/**
 * A student's board, drawn sharp at whatever size CSS gives it (the wrapper
 * sets the 4:3 shape). It coalesces updates onto animation frames and draws
 * new stroke segments incrementally when possible, falling back to a full
 * redraw on resize, undo, clear, or when the browser discards the canvas.
 */
function BoardCanvas({ board = EMPTY_TEACHER_BOARD, className = '' }: BoardCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<BoardRenderCursor | null>(null);
  const rafRef = useRef<number | null>(null);
  const picture = useContext(BoardPictureContext);

  const draw = useCallback((forceFull = false) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    cursorRef.current = renderBoardIncremental(
      ctx,
      board,
      canvas.width,
      canvas.height,
      picture,
      forceFull ? null : cursorRef.current,
    );
  }, [board, picture]);

  const drawRef = useRef(draw);
  drawRef.current = draw;

  // Match the canvas's pixels to its size on screen (sharp on high-resolution displays).
  useEffect(() => {
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    if (!wrapper || !canvas) return;

    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(wrapper.clientWidth * ratio));
      const height = Math.max(1, Math.round(wrapper.clientHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        cursorRef.current = null;
        drawRef.current(true);
      }
    };

    resize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', resize);
      return () => window.removeEventListener('resize', resize);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (typeof requestAnimationFrame !== 'function') {
      drawRef.current(false);
      return;
    }
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      drawRef.current(false);
    });
  }, [draw]);

  useEffect(() => () => {
    if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const redraw = () => {
      cursorRef.current = null;
      drawRef.current(true);
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') redraw();
    };
    canvas.addEventListener('contextrestored', redraw);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      canvas.removeEventListener('contextrestored', redraw);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return (
    <div ref={wrapperRef} className={`td-board ${className}`}>
      <canvas ref={canvasRef} width={4} height={3} />
    </div>
  );
}

export default BoardCanvas;

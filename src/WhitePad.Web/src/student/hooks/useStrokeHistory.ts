import { Dispatch, MutableRefObject, SetStateAction, useState } from 'react';
import { useLatest } from '../../shared/hooks/useLatest';

type StrokeHistoryState = {
  strokeHistory: string[];
  setStrokeHistory: Dispatch<SetStateAction<string[]>>;
  strokeHistoryRef: MutableRefObject<string[]>;
  undoneStrokes: string[];
  setUndoneStrokes: Dispatch<SetStateAction<string[]>>;
};

export function useStrokeHistory(initialHistory: string[] = [], initialUndone: string[] = []): StrokeHistoryState {
  const [strokeHistory, setStrokeHistory] = useState<string[]>(initialHistory);
  const [undoneStrokes, setUndoneStrokes] = useState<string[]>(initialUndone);
  const strokeHistoryRef = useLatest(strokeHistory);

  return {
    strokeHistory,
    setStrokeHistory,
    strokeHistoryRef,
    undoneStrokes,
    setUndoneStrokes,
  };
}

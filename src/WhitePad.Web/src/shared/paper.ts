import type { PaperColor } from './types/messages';

/**
 * Paper colours a student can pick. Besides white and buff (exercise-book
 * paper) these are the pale tints used as coloured overlays for visual stress,
 * so a student who reads better on, say, blue can draw on blue.
 *
 * The iPad app has the same list (PaperColor in DrawingStroke.swift): keep the
 * values, colours and order in step.
 */
export interface PaperOption {
  value: PaperColor;
  label: string;
  /** The paper itself. */
  fill: string;
  /** Lines and squares on this paper. */
  line: string;
  /** Dots on this paper. */
  dot: string;
}

export const PAPER_OPTIONS: PaperOption[] = [
  { value: 'white', label: 'White', fill: '#FFFFFF', line: '#E2E2E2', dot: '#CFCFCF' },
  { value: 'buff', label: 'Buff', fill: '#F4E4BC', line: '#D3BC85', dot: '#BFA468' },
  { value: 'yellow', label: 'Yellow', fill: '#FFF5B8', line: '#E3D481', dot: '#CDBC62' },
  { value: 'blue', label: 'Blue', fill: '#DCEBFA', line: '#B2CBE6', dot: '#94B2D3' },
  { value: 'green', label: 'Green', fill: '#DDF2DC', line: '#B3D6B1', dot: '#94BF92' },
  { value: 'pink', label: 'Pink', fill: '#FBDDE6', line: '#E3B4C2', dot: '#D198A9' },
  { value: 'lilac', label: 'Lilac', fill: '#E9DEF6', line: '#C9B6E0', dot: '#B19BCF' },
  { value: 'grey', label: 'Grey', fill: '#E5E7EB', line: '#C4C8CF', dot: '#A9AEB7' },
];

const BY_VALUE = new Map(PAPER_OPTIONS.map(option => [option.value, option]));

/** The paper for a value, white for anything unknown (e.g. from a newer app). */
export function paperFor(value: string | null | undefined): PaperOption {
  return BY_VALUE.get(value as PaperColor) ?? PAPER_OPTIONS[0];
}

export function isPaperColor(value: unknown): value is PaperColor {
  return typeof value === 'string' && BY_VALUE.has(value as PaperColor);
}

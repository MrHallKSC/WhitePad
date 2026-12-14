import { useEffect, useLayoutEffect, useRef, useState, memo, type ComponentType, type ReactNode } from 'react';
import type { BackgroundType, InputMode, PaperColor } from '../shared/types/messages';
import { PAPER_OPTIONS, paperFor } from '../shared/paper';
import { signOut } from '../shared/account';
import { formatVersion } from '../shared/version';
import type { DrawingPrefs } from './drawingPrefs';
import {
  PenIcon, EraserIcon, LineIcon, RectangleIcon, CircleIcon, ArrowIcon,
  AxesLIcon, AxesCrossIcon, UndoIcon, RedoIcon, TrashIcon, CheckIcon, QuestionIcon,
  BgNoneIcon, BgDottedIcon, BgLinedIcon, BgSquaresIcon, ShapesIcon, PageIcon, MoreIcon,
  ChevronLeftIcon, ChevronRightIcon, KeyboardIcon, DownloadIcon,
} from './icons';

export type ToolType = 'pen' | 'eraser' | 'line' | 'rectangle' | 'circle' | 'arrow' | 'axesL' | 'axesCross';

type ConfidenceLevel = 'none' | 'red' | 'amber' | 'green';

interface ToolbarProps {
  signedIn: boolean;
  currentColor: string;
  currentThickness: number;
  currentTool: ToolType;
  currentConfidence: ConfidenceLevel;
  currentBackground: BackgroundType;
  currentPaperColor: PaperColor;
  prefs: DrawingPrefs;
  onPrefsChange: (change: Partial<DrawingPrefs>) => void;
  onColorChange: (color: string) => void;
  onThicknessChange: (thickness: number) => void;
  onToolChange: (tool: ToolType) => void;
  onConfidenceChange: (level: ConfidenceLevel) => void;
  onBackgroundChange: (background: BackgroundType) => void;
  onPaperColorChange: (paperColor: PaperColor) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  /** Saves a picture of the board (or the typed answer) on this device. */
  onDownload: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Drawing or typing the answer. */
  inputMode: InputMode;
  onInputModeChange: (mode: InputMode) => void;
  /** Something to clear (the drawing, or the typed answer when typing). */
  canClear: boolean;
}

type IconComponent = ComponentType<{ size?: number }>;

/** Ink colours (same list and order as the iPad app). */
export const INK_COLORS: Array<{ name: string; hex: string }> = [
  { name: 'Black', hex: '#000000' },
  { name: 'Red', hex: '#E11D48' },
  { name: 'Amber', hex: '#F59E0B' },
  { name: 'Green', hex: '#22C55E' },
  { name: 'Blue', hex: '#2563EB' },
  { name: 'Purple', hex: '#7C3AED' },
];

const THICKNESSES: Array<{ value: number; label: string }> = [
  { value: 2, label: 'Fine' },
  { value: 4, label: 'Thin' },
  { value: 6, label: 'Medium' },
  { value: 8, label: 'Thick' },
  { value: 10, label: 'Extra thick' },
];

const SHAPE_OPTIONS: Array<{ tool: ToolType; Icon: IconComponent; label: string }> = [
  { tool: 'line', Icon: LineIcon, label: 'Line' },
  { tool: 'arrow', Icon: ArrowIcon, label: 'Arrow' },
  { tool: 'rectangle', Icon: RectangleIcon, label: 'Rectangle' },
  { tool: 'circle', Icon: CircleIcon, label: 'Circle' },
  { tool: 'axesL', Icon: AxesLIcon, label: 'Axes (corner)' },
  { tool: 'axesCross', Icon: AxesCrossIcon, label: 'Axes (cross)' },
];

const ERASER_OPTIONS: Array<{ wholeStrokes: boolean; label: string; hint: string }> = [
  { wholeStrokes: true, label: 'Whole strokes', hint: 'Touch a line to remove all of it' },
  { wholeStrokes: false, label: 'Just where I rub', hint: 'Rub out part of a line' },
];

const BACKGROUND_OPTIONS: Array<{ value: BackgroundType; Icon: IconComponent; label: string }> = [
  { value: 'none', Icon: BgNoneIcon, label: 'Plain' },
  { value: 'dotted', Icon: BgDottedIcon, label: 'Dots' },
  { value: 'lined', Icon: BgLinedIcon, label: 'Lines' },
  { value: 'squares', Icon: BgSquaresIcon, label: 'Squares' },
];

const CONFIDENCE_OPTIONS: Array<{ value: ConfidenceLevel; color: string; label: string }> = [
  { value: 'green', color: '#22C55E', label: 'Got it' },
  { value: 'amber', color: '#F59E0B', label: 'Unsure' },
  { value: 'red', color: '#E11D48', label: 'Need help' },
  { value: 'none', color: '#9CA3AF', label: 'Not set' },
];

const CONFIDENCE_COLORS: Record<ConfidenceLevel, string> = {
  none: '#9CA3AF',
  red: '#E11D48',
  amber: '#F59E0B',
  green: '#22C55E',
};

type Panel = 'pen' | 'eraser' | 'shapes' | 'ink' | 'page' | 'confidence' | 'more';

const isShapeTool = (tool: ToolType) => SHAPE_OPTIONS.some(option => option.tool === tool);

function Toolbar({
  signedIn,
  currentColor,
  currentThickness,
  currentTool,
  currentConfidence,
  currentBackground,
  currentPaperColor,
  prefs,
  onPrefsChange,
  onColorChange,
  onThicknessChange,
  onToolChange,
  onConfidenceChange,
  onBackgroundChange,
  onPaperColorChange,
  onUndo,
  onRedo,
  onClear,
  onDownload,
  canUndo,
  canRedo,
  inputMode,
  onInputModeChange,
  canClear,
}: ToolbarProps) {
  const typing = inputMode === 'type';
  const [openPanel, setOpenPanel] = useState<{ panel: Panel; top: number } | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [lastShape, setLastShape] = useState<ToolType>(isShapeTool(currentTool) ? currentTool : 'line');
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isShapeTool(currentTool)) setLastShape(currentTool);
  }, [currentTool]);

  // Close a panel on a tap anywhere else (including starting to draw) or Escape.
  useEffect(() => {
    if (!openPanel) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      setOpenPanel(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpenPanel(null);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openPanel]);

  const togglePanel = (panel: Panel, button: HTMLButtonElement) => {
    triggerRef.current = button;
    setOpenPanel(current => (current?.panel === panel ? null : { panel, top: button.offsetTop }));
  };

  const closePanel = () => setOpenPanel(null);

  const panelTrigger = (panel: Panel) => ({
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': openPanel?.panel === panel,
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => togglePanel(panel, e.currentTarget),
  });

  const ShapeIcon = SHAPE_OPTIONS.find(option => option.tool === lastShape)?.Icon ?? ShapesIcon;
  const ink = INK_COLORS.find(c => c.hex === currentColor);
  const paper = paperFor(currentPaperColor);
  const CollapseIcon = prefs.leftHanded ? ChevronRightIcon : ChevronLeftIcon;
  const ExpandIcon = prefs.leftHanded ? ChevronLeftIcon : ChevronRightIcon;
  const activeToolLabel = typing ? 'Typing'
    : currentTool === 'pen' ? 'Pen' : currentTool === 'eraser' ? 'Eraser'
      : SHAPE_OPTIONS.find(option => option.tool === currentTool)?.label ?? 'Pen';
  const ActiveIcon = typing ? KeyboardIcon
    : currentTool === 'pen' ? PenIcon : currentTool === 'eraser' ? EraserIcon
      : SHAPE_OPTIONS.find(option => option.tool === currentTool)?.Icon ?? PenIcon;
  // Picking a drawing tool while typing goes back to drawing.
  const pickTool = (tool: ToolType) => {
    if (typing) onInputModeChange('draw');
    onToolChange(tool);
    closePanel();
  };
  // The pen and eraser: a tap picks the tool; a tap on the tool in use opens
  // its options (the pen's size, the eraser's kind).
  const toolButton = (tool: 'pen' | 'eraser') => ({
    'aria-expanded': !typing && currentTool === tool ? openPanel?.panel === tool : undefined,
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      if (!typing && currentTool === tool) togglePanel(tool, e.currentTarget);
      else pickTool(tool);
    },
  });
  const sizeRow = (
    <div className="wp-size-row" role="group" aria-label="Size">
      {THICKNESSES.map(({ value, label }) => (
        <button
          type="button"
          key={value}
          className={`wp-size-btn ${currentThickness === value ? 'active' : ''}`}
          onClick={() => onThicknessChange(value)}
          aria-label={label}
          aria-pressed={currentThickness === value}
          title={label}
        >
          <span className="wp-size-dot" style={{ width: value * 2, height: value * 2, backgroundColor: currentColor }} />
        </button>
      ))}
    </div>
  );

  const confidenceLabel = CONFIDENCE_OPTIONS.find(option => option.value === currentConfidence)?.label ?? 'Not set';

  return (
    <div
      ref={rootRef}
      className={`wp-chrome ${prefs.leftHanded ? 'left-handed' : ''}`}
    >
      {/* Tool rail on the leading edge (trailing edge when left-handed) */}
      <div className="wp-rail-dock">
        {prefs.railCollapsed ? (
          <button
            type="button"
            className="wp-glass wp-rail-collapsed"
            onClick={() => onPrefsChange({ railCollapsed: false })}
            aria-label={`Show tools (${activeToolLabel}, ${ink?.name ?? 'colour'})`}
          >
            <ActiveIcon size={22} />
            {!typing && <span className="wp-rail-collapsed-ink" style={{ backgroundColor: currentColor }} />}
            <ExpandIcon size={16} />
          </button>
        ) : (
          <nav className="wp-glass wp-rail" aria-label="Drawing tools">
            <RailButton
              label={!typing && currentTool === 'pen' ? 'Pen size' : 'Pen'}
              pressed={!typing && currentTool === 'pen'}
              {...toolButton('pen')}
            >
              <PenIcon size={22} />
            </RailButton>
            {!typing && (
              <>
                <RailButton
                  label={currentTool === 'eraser' ? 'Eraser options' : 'Eraser'}
                  pressed={currentTool === 'eraser'}
                  {...toolButton('eraser')}
                >
                  <EraserIcon size={22} />
                </RailButton>
                <RailButton
                  label="Shapes"
                  pressed={isShapeTool(currentTool)}
                  {...panelTrigger('shapes')}
                >
                  <ShapeIcon size={22} />
                </RailButton>
              </>
            )}
            <RailButton
              label="Type your answer"
              pressed={typing}
              onClick={() => { onInputModeChange('type'); closePanel(); }}
            >
              <KeyboardIcon size={22} />
            </RailButton>

            <span className="wp-rail-divider" aria-hidden="true" />

            {!typing && (
              <>
                <RailButton label={`Colour: ${ink?.name ?? 'custom'}`} {...panelTrigger('ink')}>
                  <span className="wp-ink-preview" style={{ backgroundColor: currentColor, width: 22, height: 22 }} />
                </RailButton>

                <span className="wp-rail-divider" aria-hidden="true" />

                <RailButton label="Undo" onClick={onUndo} disabled={!canUndo}>
                  <UndoIcon size={22} />
                </RailButton>
                <RailButton label="Redo" onClick={onRedo} disabled={!canRedo}>
                  <RedoIcon size={22} />
                </RailButton>
              </>
            )}
            {/* Asks first (below), so a stray tap doesn't wipe the answer. */}
            <RailButton
              label={typing ? 'Clear typing' : 'Clear board'}
              disabled={!canClear}
              onClick={() => { closePanel(); setShowClearConfirm(true); }}
            >
              <TrashIcon size={22} />
            </RailButton>

            <span className="wp-rail-divider" aria-hidden="true" />

            <RailButton label={`Page: ${paper.label}`} {...panelTrigger('page')}>
              <span className="wp-page-preview" style={{ backgroundColor: paper.fill }}>
                <PageIcon size={20} />
              </span>
            </RailButton>
            <RailButton label="Hide tools" onClick={() => { closePanel(); onPrefsChange({ railCollapsed: true }); }}>
              <CollapseIcon size={18} />
            </RailButton>
          </nav>
        )}

        {openPanel?.panel === 'shapes' && (
          <Popover label="Shapes" top={openPanel.top} className="wp-shapes-panel">
            <div className="wp-shape-grid">
              {SHAPE_OPTIONS.map(({ tool, Icon, label }) => (
                <button
                  type="button"
                  key={tool}
                  className={`wp-option-tile ${currentTool === tool ? 'active' : ''}`}
                  aria-pressed={currentTool === tool}
                  onClick={() => pickTool(tool)}
                >
                  <Icon size={24} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <h3 className="wp-panel-label">Size</h3>
            {sizeRow}
          </Popover>
        )}

        {openPanel?.panel === 'pen' && (
          <Popover label="Pen size" top={openPanel.top} className="wp-ink-panel">
            <h3 className="wp-panel-label">Pen size</h3>
            {sizeRow}
          </Popover>
        )}

        {openPanel?.panel === 'eraser' && (
          <Popover label="Eraser" top={openPanel.top} className="wp-eraser-panel">
            <h3 className="wp-panel-label">Eraser</h3>
            {ERASER_OPTIONS.map(({ wholeStrokes, label, hint }) => (
              <button
                type="button"
                key={label}
                className={`wp-menu-row ${prefs.eraseWholeStrokes === wholeStrokes ? 'active' : ''}`}
                aria-pressed={prefs.eraseWholeStrokes === wholeStrokes}
                onClick={() => { onPrefsChange({ eraseWholeStrokes: wholeStrokes }); closePanel(); }}
              >
                <span className="wp-menu-text">
                  {label}
                  <span className="wp-menu-hint">{hint}</span>
                </span>
                {prefs.eraseWholeStrokes === wholeStrokes && <CheckIcon size={16} />}
              </button>
            ))}
          </Popover>
        )}

        {openPanel?.panel === 'ink' && (
          <Popover label="Colour" top={openPanel.top} className="wp-ink-panel">
            <h3 className="wp-panel-label">Colour</h3>
            <div className="wp-swatch-row" role="group" aria-label="Colour">
              {INK_COLORS.map(({ name, hex }) => (
                <button
                  type="button"
                  key={hex}
                  className={`wp-swatch ${currentColor === hex ? 'active' : ''}`}
                  style={{ backgroundColor: hex }}
                  onClick={() => onColorChange(hex)}
                  title={name}
                  aria-label={name}
                  aria-pressed={currentColor === hex}
                />
              ))}
            </div>
          </Popover>
        )}

        {openPanel?.panel === 'page' && (
          <Popover label="Page" top={openPanel.top} className="wp-page-panel">
            <h3 className="wp-panel-label">Paper</h3>
            <div className="wp-background-row" role="group" aria-label="Paper style">
              {BACKGROUND_OPTIONS.map(({ value, Icon, label }) => (
                <button
                  type="button"
                  key={value}
                  className={`wp-option-tile ${currentBackground === value ? 'active' : ''}`}
                  aria-pressed={currentBackground === value}
                  onClick={() => onBackgroundChange(value)}
                >
                  <Icon size={22} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <h3 className="wp-panel-label">Colour</h3>
            <div className="wp-paper-grid" role="group" aria-label="Paper colour">
              {PAPER_OPTIONS.map(option => (
                <button
                  type="button"
                  key={option.value}
                  className={`wp-paper-option ${currentPaperColor === option.value ? 'active' : ''}`}
                  aria-pressed={currentPaperColor === option.value}
                  onClick={() => onPaperColorChange(option.value)}
                >
                  <span className="wp-paper-swatch" style={{ backgroundColor: option.fill }}>
                    {currentPaperColor === option.value && <CheckIcon size={16} />}
                  </span>
                  <span>{option.label}</span>
                </button>
              ))}
            </div>
          </Popover>
        )}
      </div>

      {/* Confidence and more, in the opposite top corner */}
      <div className="wp-corner-dock">
        <button
          type="button"
          className="wp-glass wp-round-btn wp-confidence-toggle"
          aria-label={`How are you feeling? ${confidenceLabel}`}
          {...panelTrigger('confidence')}
        >
          <span className="wp-confidence-light" style={{ backgroundColor: CONFIDENCE_COLORS[currentConfidence] }}>
            {currentConfidence === 'none' && <QuestionIcon size={16} />}
          </span>
        </button>
        <button
          type="button"
          className="wp-glass wp-round-btn"
          aria-label="More"
          {...panelTrigger('more')}
        >
          <MoreIcon size={22} />
        </button>

        {openPanel?.panel === 'confidence' && (
          <Popover label="How are you feeling?" className="wp-corner-panel">
            <h3 className="wp-panel-label">How are you feeling?</h3>
            {CONFIDENCE_OPTIONS.map(({ value, color, label }) => (
              <button
                type="button"
                key={value}
                className={`wp-menu-row ${currentConfidence === value ? 'active' : ''}`}
                aria-pressed={currentConfidence === value}
                onClick={() => { onConfidenceChange(value); closePanel(); }}
              >
                <span className="wp-confidence-dot" style={{ backgroundColor: color }} />
                <span className="wp-menu-text">{label}</span>
                {currentConfidence === value && <CheckIcon size={16} />}
              </button>
            ))}
          </Popover>
        )}

        {openPanel?.panel === 'more' && (
          <Popover label="More" className="wp-corner-panel">
            <button
              type="button"
              className="wp-menu-row"
              onClick={() => { closePanel(); onDownload(); }}
            >
              <DownloadIcon size={18} />
              <span className="wp-menu-text">Download image</span>
            </button>
            <span className="wp-menu-divider" aria-hidden="true" />
            <Toggle
              label="Left-handed layout"
              hint="Tools on the right"
              checked={prefs.leftHanded}
              onChange={value => onPrefsChange({ leftHanded: value })}
            />
            {signedIn && <button type="button" className="wp-menu-row" onClick={() => signOut()}>Sign out</button>}
            <p className="wp-panel-version">WhitePad {formatVersion()}</p>
          </Popover>
        )}
      </div>

      {showClearConfirm && (
        <div className="modal-overlay">
          <div className="modal" role="alertdialog" aria-labelledby="clear-board-title">
            <h3 id="clear-board-title">{typing ? 'Clear your typing?' : 'Clear your board?'}</h3>
            <p>
              {typing
                ? "This removes what you typed here and on your teacher's screen."
                : "This removes your drawing here and on your teacher's screen."}
            </p>
            <div className="modal-buttons">
              <button className="button danger" onClick={() => { onClear(); setShowClearConfirm(false); }}>
                Clear
              </button>
              <button className="button" onClick={() => setShowClearConfirm(false)} autoFocus>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface RailButtonProps {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  children: ReactNode;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  'aria-haspopup'?: 'dialog';
  'aria-expanded'?: boolean;
}

function RailButton({ label, pressed, disabled, children, onClick, ...aria }: RailButtonProps) {
  return (
    <button
      type="button"
      className={`wp-rail-btn ${pressed ? 'active' : ''}`}
      aria-label={label}
      aria-pressed={aria['aria-haspopup'] ? undefined : pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
      {...aria}
    >
      {children}
    </button>
  );
}

function Popover({ label, top, className, children }: { label: string; top?: number; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);

  // Opened beside its button, but moved up or down to stay on screen. Uses
  // layout sizes, not getBoundingClientRect, which the opening animation scales.
  useLayoutEffect(() => {
    const el = ref.current;
    const dock = el?.offsetParent;
    if (!el || !dock || top === undefined) return;
    const margin = 12;
    const naturalTop = dock.getBoundingClientRect().top + top;
    const naturalBottom = naturalTop + el.offsetHeight;
    let next = 0;
    if (naturalBottom > window.innerHeight - margin) next = window.innerHeight - margin - naturalBottom;
    if (naturalTop + next < margin) next = margin - naturalTop;
    setShift(next);
  }, [top]);

  return (
    <div
      ref={ref}
      className={`wp-glass wp-popover ${className ?? ''}`}
      role="dialog"
      aria-label={label}
      style={top === undefined ? undefined : { top: top + shift }}
    >
      {children}
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="wp-menu-row wp-toggle-row"
      onClick={() => onChange(!checked)}
    >
      <span className="wp-menu-text">
        {label}
        {hint && <span className="wp-menu-hint">{hint}</span>}
      </span>
      <span className={`wp-switch ${checked ? 'on' : ''}`} aria-hidden="true" />
    </button>
  );
}

export default memo(Toolbar);

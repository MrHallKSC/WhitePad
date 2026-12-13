import { ReactNode, RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CheckIcon } from './icons';

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** A setting that is on or off (shown with a tick). */
  checked?: boolean;
  hint?: string;
}

export type MenuEntry = MenuItem | 'divider';

interface MenuListProps {
  items: MenuEntry[];
  label: string;
  onClose: () => void;
  /** Fixed position on screen (a right-click); otherwise placed by CSS under its button. */
  at?: { x: number; y: number };
  footer?: ReactNode;
  /** The button that opens the menu: pressing it again toggles rather than closes and reopens. */
  anchorRef?: RefObject<HTMLElement>;
}

/** A list of actions. Closes on Escape, a click elsewhere or choosing an item; arrow keys move between items. */
export function MenuList({ items, label, onClose, at, footer, anchorRef }: MenuListProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(at);

  // Keep a right-click menu on screen.
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!at || !menu) return;
    const x = Math.min(at.x, window.innerWidth - menu.offsetWidth - 8);
    const y = Math.min(at.y, window.innerHeight - menu.offsetHeight - 8);
    setPosition({ x: Math.max(8, x), y: Math.max(8, y) });
  }, [at]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus();
    const handlePointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !anchorRef?.current?.contains(target)) onClose();
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    // Registered after the click that opened the menu has finished.
    const timer = window.setTimeout(() => document.addEventListener('pointerdown', handlePointer), 0);
    document.addEventListener('keydown', handleKey, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose, anchorRef]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const options = [...(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? [])];
    const index = options.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
    options[(next + options.length) % options.length]?.focus();
  };

  return (
    <div
      ref={ref}
      className={`td-menu ${at ? 'td-menu-fixed' : ''}`}
      role="menu"
      aria-label={label}
      style={position ? { left: position.x, top: position.y } : undefined}
      onKeyDown={handleKeyDown}
      onContextMenu={event => event.preventDefault()}
    >
      {items.map((item, i) =>
        item === 'divider' ? (
          <div key={`divider-${i}`} className="td-menu-divider" role="separator" />
        ) : (
          <button
            key={item.label}
            type="button"
            role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={item.checked}
            className={`td-menu-item ${item.danger ? 'danger' : ''}`}
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            <span className="td-menu-icon">{item.icon}</span>
            <span className="td-menu-text">
              {item.label}
              {item.hint && <span className="td-menu-hint">{item.hint}</span>}
            </span>
            {item.checked && <CheckIcon size={16} className="td-menu-check" />}
          </button>
        ),
      )}
      {footer && <div className="td-menu-footer">{footer}</div>}
    </div>
  );
}

interface MenuButtonProps {
  label: string;
  items: MenuEntry[];
  children: ReactNode;
  className?: string;
  title?: string;
  footer?: ReactNode;
}

/** A button that opens a menu under itself. */
export function MenuButton({ label, items, children, className = '', title, footer }: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  return (
    <div className="td-menu-anchor">
      <button
        ref={buttonRef}
        type="button"
        className={className}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        title={title ?? label}
        onClick={() => setOpen(o => !o)}
      >
        {children}
      </button>
      {open && <MenuList items={items} label={label} onClose={close} footer={footer} anchorRef={buttonRef} />}
    </div>
  );
}

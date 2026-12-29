import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { focusables, useLayer } from "../lib/layers";
import { isIPad } from "../lib/runtime";
import type { Toast } from "../store";

const paths: Record<string, ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  back: <path d="M15 18l-6-6 6-6" />,
  undo: <path d="M9 14L4 9l5-5M4 9h11a5 5 0 010 10h-3" />,
  redo: <path d="M15 14l5-5-5-5M20 9H9a5 5 0 000 10h3" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a1 1 0 011-1h10" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <path d="M21 17l-5-5-9 8" />
    </>
  ),
  layout: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16M3 12h9" />
    </>
  ),
  download: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  check: <path d="M5 12l5 5 9-10" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  crop: <path d="M6 2v14a2 2 0 002 2h14M2 6h14a2 2 0 012 2v14" />,
  rotate: <path d="M20 12a8 8 0 11-2.3-5.7M20 4v5h-5" />,
  folder: <path d="M3 6a1 1 0 011-1h5l2 2h9a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1z" />,
  front: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="1" />
      <path d="M4 16V5a1 1 0 011-1h11" />
    </>
  ),
  back2: (
    <>
      <rect x="4" y="4" width="12" height="12" rx="1" />
      <path d="M20 8v11a1 1 0 01-1 1H8" />
    </>
  ),
  wand: <path d="M15 4V2M15 10V8M11 6h2M17 6h2M4 20L14 10M18 13l1 1M10 4l1 1" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1.5" />
      <circle cx="12" cy="12" r="1.5" />
      <circle cx="19" cy="12" r="1.5" />
    </>
  ),
  book: <path d="M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 21V5M19 19v2H6" />,
  eye: (
    <>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  panelLeft: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </>
  ),
  panelRight: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M15 4v16" />
    </>
  ),
  rotateLeft: <path d="M4 12a8 8 0 102.3-5.7M4 4v5h5" />,
  guides: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="1" />
      <path d="M8 4v16M4 16h16" strokeDasharray="2 2.5" />
    </>
  ),
  pencil: <path d="M4 20l1-4L16 5l3 3L8 19zM13.5 7.5l3 3" />,
  share: <path d="M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2" />,
  sparkle: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />,
  zoomIn: <path d="M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5M11 8v6M8 11h6" />,
  zoomOut: <path d="M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5M8 11h6" />,
  palette: (
    <>
      <path d="M12 3a9 9 0 100 18c1 0 1.5-.8 1.5-1.5 0-1-.8-1.3-.8-2.3 0-.9.7-1.7 1.8-1.7H17a4 4 0 004-4c0-4.7-4-8.5-9-8.5z" />
      <circle cx="7.5" cy="11" r="1" />
      <circle cx="10" cy="7" r="1" />
      <circle cx="15" cy="7.5" r="1" />
    </>
  ),
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? null}
    </svg>
  );
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useLayer(onClose, { ref });
  return (
    <div className="modal-backdrop" data-modal onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} data-layer>
        <header>
          <h2 id={titleId}>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

/** Where a popover opens: below (or above) an element, or at a point. */
export type PopoverAnchor = DOMRect | { x: number; y: number };

/**
 * A menu or small panel next to what opened it, kept inside the window.
 * Closes on Escape and on a click or tap anywhere else, which does nothing
 * more than close it.
 */
export function Popover({
  anchor,
  onClose,
  menu,
  label,
  className = "",
  children,
}: {
  anchor: PopoverAnchor;
  onClose: () => void;
  /** A list of commands: arrow keys move through it, choosing one closes it. */
  menu?: boolean;
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayer(onClose, { ref });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const edge = 8;
    const { offsetWidth: w, offsetHeight: h } = el;
    const r = "width" in anchor ? anchor : new DOMRect(anchor.x, anchor.y, 0, 0);
    const gap = r.height ? 4 : 0;
    const left = Math.max(edge, Math.min(r.left, window.innerWidth - w - edge));
    const below = r.bottom + gap;
    const top = below + h + edge <= window.innerHeight ? below : r.top - gap - h;
    setPlace({ left, top: Math.max(edge, Math.min(top, window.innerHeight - h - edge)) });
  }, [anchor]);

  // What it points at moves when the window changes size.
  useEffect(() => {
    window.addEventListener("resize", onClose);
    return () => window.removeEventListener("resize", onClose);
  }); // onClose is a new function each time

  function onKeyDown(e: React.KeyboardEvent) {
    if (!menu || !ref.current) return;
    const items = focusables(ref.current);
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: i + 1, ArrowUp: i < 0 ? items.length - 1 : i - 1, Home: 0, End: items.length - 1 }[e.key];
    if (next === undefined || (e.target as HTMLElement).matches("input")) return;
    e.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }

  return createPortal(
    <>
      <div
        className="popover-backdrop"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div
        ref={ref}
        className={`${menu ? "menu" : "popover"} ${className}`}
        role={menu ? "menu" : "dialog"}
        aria-modal={menu ? undefined : true}
        aria-label={label}
        tabIndex={-1}
        data-layer
        // Not `visibility`, which would keep focus from going in.
        style={place ?? { left: 0, top: 0, opacity: 0 }}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        onClick={(e) => {
          e.stopPropagation();
          if (menu && (e.target as HTMLElement).closest("button.menu-item")) onClose();
        }}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

/** A button that opens a `Popover` below itself. */
export function PopoverButton({
  label,
  title,
  className = "btn small",
  ariaLabel,
  menu,
  popoverClass,
  children,
}: {
  label: ReactNode;
  title?: string;
  className?: string;
  ariaLabel?: string;
  menu?: boolean;
  popoverClass?: string;
  children: ReactNode;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  return (
    <>
      <button
        className={`${className} ${anchor ? "open" : ""}`}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup={menu ? "menu" : "dialog"}
        aria-expanded={!!anchor}
        onClick={(e) => {
          e.stopPropagation();
          setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect());
        }}
        // Down opens a menu, as it does for the system's own.
        onKeyDown={(e) => {
          if (!menu || anchor || e.key !== "ArrowDown") return;
          e.preventDefault();
          e.stopPropagation();
          setAnchor(e.currentTarget.getBoundingClientRect());
        }}
      >
        {label}
      </button>
      {anchor && (
        <Popover anchor={anchor} menu={menu} label={ariaLabel ?? title} className={popoverClass} onClose={() => setAnchor(null)}>
          {children}
        </Popover>
      )}
    </>
  );
}

/** One line of a menu. `checked` (true or false) keeps room for a tick. */
export function MenuItem({
  children,
  onClick,
  checked,
  radio,
  disabled,
  danger,
  shortcut,
}: {
  children: ReactNode;
  onClick: () => void;
  checked?: boolean;
  /** One of several, rather than on or off. */
  radio?: boolean;
  disabled?: boolean;
  danger?: boolean;
  shortcut?: string;
}) {
  return (
    <button
      role={checked === undefined ? "menuitem" : radio ? "menuitemradio" : "menuitemcheckbox"}
      aria-checked={checked}
      className={`menu-item ${danger ? "danger" : ""} ${checked === undefined ? "" : "checkable"}`}
      disabled={disabled}
      onClick={onClick}
    >
      {checked !== undefined && <span className="tick">{checked && <Icon name="check" size={14} />}</span>}
      <span className="menu-text">{children}</span>
      {shortcut && !isIPad && <kbd>{shortcut}</kbd>}
    </button>
  );
}

export const MenuSeparator = () => <div className="menu-separator" role="separator" />;

/** One choice out of a few. Arrow keys move between them, as in any radio group. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className = "segmented",
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label?: string;
  className?: string;
}) {
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    const i = (options.findIndex((o) => o.value === value) + by + options.length) % options.length;
    onChange(options[i].value);
    (e.currentTarget.children[i] as HTMLElement).focus();
  }
  return (
    <div className={className} role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1}
          className={value === o.value ? "on" : ""}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  const list = (errors: boolean) =>
    toasts
      .filter((t) => (t.kind === "error") === errors)
      .map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span>{t.message}</span>
          {t.action && (
            <button
              onClick={() => {
                onDismiss(t.id);
                t.action?.run();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ));
  return (
    <div className="toasts">
      <div role="status">{list(false)}</div>
      <div role="alert">{list(true)}</div>
    </div>
  );
}

export function ProgressOverlay({ message, progress }: { message: string; progress?: number }) {
  return (
    <div className="progress-overlay">
      <div className="progress-card">
        <div className="progress-msg" role="status">
          {message}
        </div>
        <div
          className="progress-bar"
          role="progressbar"
          aria-label={message}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress === undefined ? undefined : Math.round(progress * 100)}
        >
          <div
            className={progress === undefined ? "indeterminate" : ""}
            style={progress === undefined ? undefined : { width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}

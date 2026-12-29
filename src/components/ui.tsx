import { useState, type ReactNode } from "react";
import { useLayer } from "../lib/layers";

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
  useLayer(onClose);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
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

/**
 * A menu or small panel next to what opened it. Closes on Escape and on a
 * click or tap anywhere else, which does nothing more than close it.
 */
export function Popover({
  onClose,
  menu,
  className = "",
  style,
  children,
}: {
  onClose: () => void;
  /** A list of commands: also closes when one is chosen. */
  menu?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: ReactNode;
}) {
  useLayer(onClose);
  return (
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
        className={`${menu ? "menu" : "popover"} ${className}`}
        role={menu ? "menu" : "dialog"}
        style={style}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (menu && (e.target as HTMLElement).closest("button")) onClose();
        }}
      >
        {children}
      </div>
    </>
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
  const [open, setOpen] = useState(false);
  return (
    <div className="popover-wrap">
      <button
        className={className}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup={menu ? "menu" : "dialog"}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        {label}
      </button>
      {open && (
        <Popover menu={menu} className={popoverClass} onClose={() => setOpen(false)}>
          {children}
        </Popover>
      )}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? "on" : ""}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toasts({ toasts }: { toasts: { id: number; message: string; kind: string }[] }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}

export function ProgressOverlay({ message, progress }: { message: string; progress?: number }) {
  return (
    <div className="progress-overlay">
      <div className="progress-card">
        <div className="progress-msg">{message}</div>
        <div className="progress-bar">
          <div
            className={progress === undefined ? "indeterminate" : ""}
            style={progress === undefined ? undefined : { width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}

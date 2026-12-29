import { useCallback, useRef, useState } from "react";
import { beginDrag, dragSurface } from "../lib/drag";
import { pageNumber, spreadLabel } from "../lib/geometry";
import { useLayer } from "../lib/layers";
import { isIPad, windowBar } from "../lib/platform";
import { useStore } from "../store";
import { spreadGeometry, SpreadView } from "./SpreadView";
import { Icon } from "./ui";

type Drag =
  | { kind: "spread"; index: number; x: number; y: number }
  | { kind: "page"; page: number; x: number; y: number };

interface Indicator {
  left: number;
  top: number;
  height: number;
}

/**
 * Full-screen view of every spread. Drag a spread by its outer edge to move
 * it, or drag a single page to move just that page.
 */
export function SpreadsOverview({ onClose }: { onClose: () => void }) {
  const { project, info, photos, apply, setSpread, spreadId } = useStore();
  const [thumbW, setThumbW] = useState(() => {
    try {
      return Number(localStorage.getItem("yearbook.overviewSize")) || 300;
    } catch {
      return 300;
    }
  });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [indicator, setIndicator] = useState<Indicator | null>(null);
  const target = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const setScroll = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    return dragSurface(el);
  }, []);

  const ref = useRef<HTMLDivElement>(null);
  useLayer(onClose, { ref });

  if (!project) return null;
  const n = project.spreads.length;
  const pageCount = info?.pageCount ?? 2 * n - 2;

  function rectOf(el: Element) {
    const g = gridRef.current!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { left: r.left - g.left, top: r.top - g.top, right: r.right - g.left, height: r.height, cx: r.left + r.width / 2 };
  }

  /** Work out where a drop at (x, y) would go and place the insertion bar. */
  function updateTarget(d: Drag, x: number, y: number) {
    const grid = gridRef.current;
    if (!grid) return;
    const selector = d.kind === "spread" ? "[data-ov-spread]" : "[data-ov-page]";
    const els = Array.from(grid.querySelectorAll<HTMLElement>(selector));
    let best: HTMLElement | null = null;
    let bestD = Infinity;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      const dist = dx * 2 + dy; // prefer the same row
      if (dist < bestD) {
        bestD = dist;
        best = el;
      }
    }
    if (!best) return;
    const r = rectOf(best);
    const after = x > r.cx;
    if (d.kind === "spread") {
      const j = Number(best.dataset.ovSpread);
      let before = after ? j + 1 : j;
      before = Math.min(Math.max(1, before), n - 1);
      target.current = before;
      const ref = els.find((e) => Number(e.dataset.ovSpread) === before);
      const prev = els.find((e) => Number(e.dataset.ovSpread) === before - 1);
      if (ref && prev && rectOf(prev).top === rectOf(ref).top) {
        const a = rectOf(prev);
        const b = rectOf(ref);
        setIndicator({ left: (a.right + b.left) / 2 - 2, top: b.top, height: b.height });
      } else if (ref) {
        const b = rectOf(ref);
        setIndicator({ left: b.left - 8, top: b.top, height: b.height });
      }
    } else {
      const q = Number(best.dataset.ovPage);
      const before = after ? q + 1 : q;
      target.current = before;
      setIndicator({ left: (after ? r.right : r.left) - 2, top: r.top, height: r.height });
    }
  }

  function open(id: string) {
    setSpread(id);
    onClose();
  }

  /** Arrow keys go from card to card, and with ⌥ (Alt) move the spread. */
  function onKeyDown(e: React.KeyboardEvent<HTMLElement>, id: string, index: number) {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open(id);
      return;
    }
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    if (e.altKey) {
      const to = index + by;
      if (index < 1 || index > n - 2 || to < 1 || to > n - 2) return;
      const card = e.currentTarget;
      // Moving its element in the page takes focus from it.
      void apply([{ op: "moveSpread", spreadId: id, index: to }]).then(() => {
        card.focus({ preventScroll: true });
        card.scrollIntoView({ block: "nearest" });
      });
      return;
    }
    const cards = Array.from(gridRef.current?.querySelectorAll<HTMLElement>(".ov-card") ?? []);
    cards[cards.indexOf(e.currentTarget) + by]?.focus();
  }

  const asButton = (id: string, index: number, label: string) => ({
    role: "button",
    tabIndex: 0,
    "aria-label": label,
    "aria-current": spreadId === id,
    "aria-keyshortcuts": "Alt+ArrowLeft Alt+ArrowRight",
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => onKeyDown(e, id, index),
  });

  function begin(e: React.PointerEvent, what: { kind: "spread"; index: number } | { kind: "page"; page: number }) {
    e.stopPropagation();
    const follow = (x: number, y: number) => {
      const d: Drag = { ...what, x, y };
      setDrag(d);
      updateTarget(d, x, y);
    };
    target.current = null;
    beginDrag(e, {
      start: (x, y) => setDrag({ ...what, x, y }),
      move(x, y) {
        follow(x, y);
        const sc = scrollRef.current;
        if (!sc) return;
        const r = sc.getBoundingClientRect();
        if (y < r.top + 60) sc.scrollBy(0, -14);
        else if (y > r.bottom - 60) sc.scrollBy(0, 14);
      },
      drop() {
        const before = target.current;
        if (before === null) return;
        if (what.kind === "spread") {
          const from = what.index;
          const to = before > from ? before - 1 : before;
          if (to !== from) void apply([{ op: "moveSpread", spreadId: project!.spreads[from].id, index: to }]);
        } else {
          const from = what.page;
          const to = Math.min(pageCount, Math.max(1, before > from ? before - 1 : before));
          if (to !== from) void apply([{ op: "movePage", from, to }]);
        }
      },
      tap() {
        // A click opens the spread in the editor.
        const idx = what.kind === "spread" ? what.index : Math.floor(what.page / 2);
        open(project!.spreads[idx].id);
      },
      end() {
        target.current = null;
        setDrag(null);
        setIndicator(null);
      },
    });
  }

  return (
    <div className="overview" ref={ref} role="dialog" aria-modal="true" aria-label="Arrange Spreads" tabIndex={-1} data-layer>
      <header className="overview-head" {...windowBar}>
        <h2>Arrange Spreads</h2>
        <span className="hint">
          {isIPad ? (
            <>
              Touch and hold a spread's <strong>edge</strong> to move it, or a <strong>page</strong> to move just that page · tap to open
            </>
          ) : (
            <>
              Drag a spread by its <strong>edge</strong> to move it · drag a <strong>page</strong> to move just that page · click to open
            </>
          )}
        </span>
        <div className="spacer" />
        <label className="overview-size">
          <Icon name="zoomOut" size={16} />
          <input
            type="range"
            min={160}
            max={520}
            value={thumbW}
            aria-label="Thumbnail size"
            onChange={(e) => {
              setThumbW(Number(e.target.value));
              try {
                localStorage.setItem("yearbook.overviewSize", e.target.value);
              } catch {
                /* ignore */
              }
            }}
          />
          <Icon name="zoomIn" size={16} />
        </label>
        <button className="btn primary" onClick={onClose}>
          Done
        </button>
      </header>
      <div className="overview-scroll" ref={setScroll}>
        <div className="overview-grid" ref={gridRef}>
          {project.cover && (
            <div
              className={`ov-card fixed ${spreadId === project.cover.id ? "current" : ""}`}
              {...asButton(project.cover.id, -1, "Cover")}
              onClick={() => open(project.cover!.id)}
            >
              <div className="ov-spread">
                <SpreadView
                  spread={project.cover}
                  geom={spreadGeometry(project.format, n, 0, info?.cover ?? null, true)}
                  scale={thumbW / ((info?.cover?.width ?? project.format.width * 2) + 2 * (info?.cover?.bleed ?? 0))}
                  photos={photos}
                  quality="thumb"
                />
              </div>
              <div className="ov-label">Cover</div>
            </div>
          )}
          {project.spreads.map((s, i) => {
            const geom = spreadGeometry(project.format, n, i, null, false);
            const scale = thumbW / (geom.w + 2 * geom.bleed);
            const fixed = i === 0 || i === n - 1;
            const pad = geom.bleed * scale;
            const pages = (["left", "right"] as const)
              .map((side) => ({ side, number: pageNumber(n, i, side) }))
              .filter((p) => p.number !== null);
            const dragging =
              drag && ((drag.kind === "spread" && drag.index === i) || (drag.kind === "page" && pages.some((p) => p.number === drag.page)));
            return (
              <div
                key={s.id}
                data-ov-spread={i}
                className={`ov-card ${fixed ? "fixed" : ""} ${spreadId === s.id ? "current" : ""} ${dragging && drag?.kind === "spread" ? "dragging" : ""}`}
                {...asButton(s.id, i, `${fixed ? "Page" : "Pages"} ${spreadLabel(n, i)}`)}
                onPointerDown={(e) => !fixed && begin(e, { kind: "spread", index: i })}
                title={fixed ? "The first and last spreads stay in place (their single pages can still be moved)" : "Drag the edge to move this spread"}
              >
                <div className="ov-spread">
                  <SpreadView spread={s} geom={geom} scale={scale} photos={photos} quality="thumb" />
                  {pages.map((p) => (
                    <div
                      key={p.side}
                      data-ov-page={p.number}
                      className={`ov-page ${drag?.kind === "page" && drag.page === p.number ? "dragging" : ""}`}
                      style={{
                        left: pad + (p.side === "left" ? 0 : project.format.width * scale),
                        top: pad,
                        width: project.format.width * scale,
                        height: project.format.height * scale,
                      }}
                      onPointerDown={(e) => begin(e, { kind: "page", page: p.number! })}
                      title={`Drag to move page ${p.number}`}
                    >
                      <span className="ov-page-num">{p.number}</span>
                    </div>
                  ))}
                </div>
                <div className="ov-label">{spreadLabel(n, i)}</div>
              </div>
            );
          })}
          {indicator && <div className="ov-indicator" style={{ left: indicator.left, top: indicator.top, height: indicator.height }} />}
        </div>
      </div>
      {drag && (
        <div className="ov-ghost" style={{ left: drag.x, top: drag.y }}>
          {drag.kind === "spread" ? `Pages ${spreadLabel(n, drag.index)}` : `Page ${drag.page}`}
        </div>
      )}
    </div>
  );
}

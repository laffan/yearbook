import { useEffect, useRef, useState } from "react";
import { pageNumber, spreadLabel } from "../lib/geometry";
import { useStore } from "../store";
import { spreadGeometry, SpreadView } from "./SpreadView";
import { Icon } from "./ui";

type Drag =
  | { kind: "spread"; index: number; x: number; y: number; moved: boolean }
  | { kind: "page"; page: number; x: number; y: number; moved: boolean };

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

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

  function begin(e: React.PointerEvent, d: Drag) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    let current = d;
    const sx = e.clientX;
    const sy = e.clientY;
    const move = (ev: PointerEvent) => {
      if (!current.moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      current = { ...current, moved: true, x: ev.clientX, y: ev.clientY };
      setDrag(current);
      updateTarget(current, ev.clientX, ev.clientY);
      const sc = scrollRef.current;
      if (sc) {
        const r = sc.getBoundingClientRect();
        if (ev.clientY < r.top + 60) sc.scrollBy(0, -14);
        else if (ev.clientY > r.bottom - 60) sc.scrollBy(0, 14);
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const before = target.current;
      target.current = null;
      setDrag(null);
      setIndicator(null);
      if (!current.moved) {
        // A click opens the spread in the editor.
        const idx = current.kind === "spread" ? current.index : Math.floor(current.page / 2);
        setSpread(project!.spreads[idx].id);
        onClose();
        return;
      }
      if (before === null) return;
      if (current.kind === "spread") {
        const from = current.index;
        const to = before > from ? before - 1 : before;
        if (to !== from) void apply([{ op: "moveSpread", spreadId: project!.spreads[from].id, index: to }]);
      } else {
        const from = current.page;
        const to = Math.min(pageCount, Math.max(1, before > from ? before - 1 : before));
        if (to !== from) void apply([{ op: "movePage", from, to }]);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  return (
    <div className="overview" role="dialog" aria-label="Arrange spreads">
      <header className="overview-head">
        <h2>Arrange spreads</h2>
        <span className="hint">
          Drag a spread by its <strong>edge</strong> to move it · drag a <strong>page</strong> to move just that page · click to open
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
      <div className="overview-scroll" ref={scrollRef}>
        <div className="overview-grid" ref={gridRef}>
          {project.cover && (
            <div className="ov-card fixed">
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
              drag?.moved && ((drag.kind === "spread" && drag.index === i) || (drag.kind === "page" && pages.some((p) => p.number === drag.page)));
            return (
              <div
                key={s.id}
                data-ov-spread={i}
                className={`ov-card ${fixed ? "fixed" : ""} ${spreadId === s.id ? "current" : ""} ${dragging && drag?.kind === "spread" ? "dragging" : ""}`}
                onPointerDown={(e) => !fixed && begin(e, { kind: "spread", index: i, x: e.clientX, y: e.clientY, moved: false })}
                title={fixed ? "The first and last spreads stay in place (their single pages can still be moved)" : "Drag the edge to move this spread"}
              >
                <div className="ov-spread">
                  <SpreadView spread={s} geom={geom} scale={scale} photos={photos} quality="thumb" />
                  {pages.map((p) => (
                    <div
                      key={p.side}
                      data-ov-page={p.number}
                      className={`ov-page ${drag?.kind === "page" && drag.page === p.number && drag.moved ? "dragging" : ""}`}
                      style={{
                        left: pad + (p.side === "left" ? 0 : project.format.width * scale),
                        top: pad,
                        width: project.format.width * scale,
                        height: project.format.height * scale,
                      }}
                      onPointerDown={(e) => begin(e, { kind: "page", page: p.number!, x: e.clientX, y: e.clientY, moved: false })}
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
      {drag?.moved && (
        <div className="ov-ghost" style={{ left: drag.x, top: drag.y }}>
          {drag.kind === "spread" ? `Pages ${spreadLabel(n, drag.index)}` : `Page ${drag.page}`}
        </div>
      )}
    </div>
  );
}

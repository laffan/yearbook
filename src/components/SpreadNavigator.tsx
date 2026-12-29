import { useCallback, useRef, useState } from "react";
import { deleteSpread, duplicateSpread, stepSpread } from "../lib/actions";
import { beginDrag, dragSurface } from "../lib/drag";
import { useEditorLayout } from "../lib/editorLayout";
import { spreadLabel } from "../lib/geometry";
import type { Spread } from "../lib/types";
import { useStore } from "../store";
import { spreadGeometry, SpreadView } from "./SpreadView";
import { Icon } from "./ui";

export function SpreadNavigator({ hidden }: { hidden: boolean }) {
  const { project, info, photos, spreadId, setSpread, apply, openDialog } = useStore();
  const { columns } = useEditorLayout();
  const THUMB_W = Math.max(80, columns.right - 40);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const setList = useCallback((el: HTMLDivElement | null) => {
    listRef.current = el;
    return dragSurface(el);
  }, []);

  if (!project) return null;
  const n = project.spreads.length;

  const thumb = (s: Spread, index: number, isCover: boolean) => {
    const geom = spreadGeometry(project.format, n, index, info?.cover ?? null, isCover);
    const scale = THUMB_W / (geom.w + 2 * geom.bleed);
    return <SpreadView spread={s} geom={geom} scale={scale} photos={photos} quality="thumb" className="thumb" />;
  };

  function startReorder(e: React.PointerEvent, index: number) {
    if (index === 0 || index === n - 1) return;
    const spreadId = project!.spreads[index].id;
    /** The spread a drop at `y` would go in front of; null leaves it where it is. */
    const before = (y: number) => {
      const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-spread-index]") ?? []);
      const above = items.filter((el) => {
        const r = el.getBoundingClientRect();
        return y > r.top + r.height / 2;
      }).length;
      const i = Math.min(Math.max(1, above), n - 1);
      return i === index || i === index + 1 ? null : i;
    };
    beginDrag(e, {
      start: () => setDragIndex(index),
      move(_x, y) {
        setDropIndex(before(y));
        const r = listRef.current?.getBoundingClientRect();
        if (r && y < r.top + 40) listRef.current?.scrollBy(0, -10);
        else if (r && y > r.bottom - 40) listRef.current?.scrollBy(0, 10);
      },
      drop(_x, y) {
        const i = before(y);
        if (i !== null) void apply([{ op: "moveSpread", spreadId, index: i > index ? i - 1 : i }]);
      },
      end() {
        setDragIndex(null);
        setDropIndex(null);
      },
    });
  }

  /** Up and Down go through the spreads, and focus goes along. */
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    const id = stepSpread(e.key === "ArrowDown" ? 1 : -1);
    const button = listRef.current?.querySelector<HTMLElement>(`[data-spread="${id}"]`);
    button?.focus();
    button?.scrollIntoView({ block: "nearest" });
  }

  const open = (s: Spread, i: number, isCover: boolean) => (
    <button
      className="nav-open"
      data-spread={s.id}
      aria-current={spreadId === s.id}
      aria-label={isCover ? "Cover" : `Spread ${spreadLabel(n, i)}`}
      onClick={() => setSpread(s.id)}
    >
      {thumb(s, i, isCover)}
      <span className="nav-label">{isCover ? "Cover" : spreadLabel(n, i)}</span>
    </button>
  );

  return (
    <aside className="navigator" hidden={hidden} aria-label="Spreads">
      <div className="panel-head">
        <div className="panel-title">
          Spreads <span className="count">{info?.pageCount ?? project.spreads.length * 2 - 2} pp</span>
        </div>
      </div>
      <div className="nav-list" ref={setList} onKeyDown={onKeyDown}>
        {project.cover && <div className={`nav-item ${spreadId === project.cover.id ? "on" : ""}`}>{open(project.cover, 0, true)}</div>}
        {project.spreads.map((s, i) => {
          const fixed = i === 0 || i === n - 1;
          return (
            <div
              key={s.id}
              data-spread-index={i}
              className={`nav-item ${spreadId === s.id ? "on" : ""} ${dragIndex === i ? "dragging" : ""} ${dropIndex === i ? "drop-target" : ""}`}
              onPointerDown={(e) => startReorder(e, i)}
            >
              {open(s, i, false)}
              <div className="nav-actions" onPointerDown={(e) => e.stopPropagation()}>
                <button className="icon-btn tiny" title="Duplicate spread" aria-label="Duplicate spread" onClick={() => void duplicateSpread(s.id)}>
                  <Icon name="copy" size={14} />
                </button>
                {!fixed && (
                  <button className="icon-btn tiny danger" title="Delete spread" aria-label="Delete spread" onClick={() => void deleteSpread(s.id)}>
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="nav-foot">
        <button className="btn small grow" onClick={() => openDialog("addSpread")} title="Add a spread" aria-label="Add a spread">
          <Icon name="plus" size={16} /> Add
        </button>
        <button className="btn small icon-only" onClick={() => openDialog("arrange")} title="Arrange spreads and pages" aria-label="Arrange spreads and pages">
          <Icon name="grid" size={16} />
        </button>
      </div>
    </aside>
  );
}

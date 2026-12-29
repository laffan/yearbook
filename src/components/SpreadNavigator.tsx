import { useCallback, useRef, useState } from "react";
import { confirmAction } from "../lib/api";
import { beginDrag, dragSurface } from "../lib/drag";
import { useEditorLayout } from "../lib/editorLayout";
import { spreadLabel } from "../lib/geometry";
import type { Spread } from "../lib/types";
import { useStore } from "../store";
import { spreadGeometry, SpreadView } from "./SpreadView";
import { TemplatePicker } from "./TemplatePicker";
import { Icon } from "./ui";

export function SpreadNavigator({ hidden, onOpenOverview }: { hidden: boolean; onOpenOverview: () => void }) {
  const { project, info, photos, spreadId, setSpread, apply } = useStore();
  const { columns } = useEditorLayout();
  const THUMB_W = Math.max(80, columns.right - 40);
  const [adding, setAdding] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const setList = useCallback((el: HTMLDivElement | null) => {
    listRef.current = el;
    return dragSurface(el);
  }, []);

  if (!project) return null;
  const n = project.spreads.length;
  const currentIndex = project.spreads.findIndex((s) => s.id === spreadId);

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

  return (
    <aside className="navigator" hidden={hidden}>
      <div className="panel-head">
        <div className="panel-title">
          Spreads <span className="count">{info?.pageCount ?? project.spreads.length * 2 - 2} pp</span>
        </div>
      </div>
      <div
        className="nav-list"
        ref={setList}
      >
        {project.cover && (
          <button className={`nav-item ${spreadId === project.cover.id ? "on" : ""}`} onClick={() => setSpread(project.cover!.id)}>
            {thumb(project.cover, 0, true)}
            <span className="nav-label">Cover</span>
          </button>
        )}
        {project.spreads.map((s, i) => {
          const fixed = i === 0 || i === n - 1;
          return (
            <div
              key={s.id}
              data-spread-index={i}
              className={`nav-item ${spreadId === s.id ? "on" : ""} ${dragIndex === i ? "dragging" : ""} ${dropIndex === i ? "drop-target" : ""}`}
              onClick={() => setSpread(s.id)}
              onPointerDown={(e) => startReorder(e, i)}
              role="button"
              tabIndex={0}
              aria-label={`Spread ${spreadLabel(n, i)}`}
            >
              {thumb(s, i, false)}
              <span className="nav-label">{spreadLabel(n, i)}</span>
              <div className="nav-actions" onPointerDown={(e) => e.stopPropagation()}>
                <button
                  className="icon-btn tiny"
                  title="Duplicate spread"
                  aria-label="Duplicate spread"
                  onClick={(e) => {
                    e.stopPropagation();
                    void apply([{ op: "duplicateSpread", spreadId: s.id }]).then((r) => {
                      const id = r?.[0]?.spreadId as string | undefined;
                      if (id) setSpread(id);
                    });
                  }}
                >
                  <Icon name="copy" size={14} />
                </button>
                {!fixed && (
                  <button
                    className="icon-btn tiny danger"
                    title="Delete spread"
                    aria-label="Delete spread"
                    onClick={async (e) => {
                      e.stopPropagation();
                      const hasPhotos = s.frames.some((f) => f.photoId);
                      if (hasPhotos && !(await confirmAction("Delete this spread? Its photos go back to the photo tray.", "Delete"))) return;
                      void apply([{ op: "deleteSpread", spreadId: s.id }]);
                    }}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="nav-foot">
        <button className="btn small primary grow" onClick={() => setAdding(true)} title="Add a spread" aria-label="Add a spread">
          <Icon name="plus" size={16} /> Add
        </button>
        <button className="btn small icon-only" onClick={onOpenOverview} title="Arrange spreads and pages" aria-label="Arrange spreads and pages">
          <Icon name="grid" size={16} />
        </button>
      </div>
      {adding && (
        <TemplatePicker
          mode="new"
          onClose={() => setAdding(false)}
          onPick={async (choice) => {
            setAdding(false);
            const after = currentIndex >= 0 && currentIndex < n - 1 ? project.spreads[currentIndex].id : undefined;
            const r = await apply([
              {
                op: "addSpread",
                after,
                spreadTemplate: choice.spread ?? undefined,
                leftTemplate: choice.left ?? undefined,
                rightTemplate: choice.right ?? undefined,
              },
            ]);
            const id = r?.[0]?.spreadId as string | undefined;
            if (id) setSpread(id);
          }}
        />
      )}
    </aside>
  );
}

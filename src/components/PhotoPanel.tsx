import { useMemo, useRef, useState } from "react";
import { placePhotos, removeFromBook } from "../lib/actions";
import { thumbUrl } from "../lib/api";
import { beginPhotoDrag, useDnd } from "../lib/dnd";
import { dragSurface, isDragging } from "../lib/drag";
import { useEditorLayout } from "../lib/editorLayout";
import { useLayer } from "../lib/layers";
import { isIPad } from "../lib/platform";
import type { Photo } from "../lib/types";
import { useStore, usedCounts } from "../store";
import { CommandItem } from "./ToolRow";
import { Icon, MenuItem, MenuSeparator, Popover, PopoverButton, Segmented } from "./ui";

export type SortKey = "filename" | "created" | "modified" | "taken" | "imported";

const SORT_LABELS: Record<SortKey, string> = {
  filename: "File name",
  created: "Date created",
  modified: "Date modified",
  taken: "Date taken",
  imported: "Date imported",
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The date a photo is sorted by (ms), or 0 when unknown. */
export function photoDate(p: Photo, key: SortKey): number {
  switch (key) {
    case "created":
      return p.fileCreated ?? p.fileModified ?? 0;
    case "modified":
      return p.fileModified ?? 0;
    case "taken":
      return p.takenAt ?? p.fileCreated ?? p.fileModified ?? 0;
    case "imported":
      return p.importedAt;
    default:
      return 0;
  }
}

export type PhotoItem =
  | { kind: "year"; key: string; label: string }
  | { kind: "month"; key: string; label: string }
  | { kind: "photo"; photo: Photo };

/**
 * Insert year and month headings between photos sorted by a date
 * ("2012", "February 2012", …). File-name order gets no headings.
 */
export function withDateHeaders(list: Photo[], key: SortKey): PhotoItem[] {
  if (key === "filename") return list.map((photo) => ({ kind: "photo", photo }));
  // EXIF capture times are stored as wall-clock time in UTC; file dates are real instants.
  const timeZone = key === "taken" ? "UTC" : undefined;
  const monthFmt = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone });
  const yearFmt = new Intl.DateTimeFormat(undefined, { year: "numeric", timeZone });
  const out: PhotoItem[] = [];
  let lastYear = "";
  let lastMonth = "";
  for (const photo of list) {
    const ms = photoDate(photo, key);
    const year = ms ? yearFmt.format(ms) : "Unknown date";
    const month = ms ? monthFmt.format(ms) : "";
    if (year !== lastYear) {
      out.push({ kind: "year", key: `y-${year}`, label: year });
      lastYear = year;
      lastMonth = "";
    }
    if (month && month !== lastMonth) {
      out.push({ kind: "month", key: `m-${month}`, label: month });
      lastMonth = month;
    }
    out.push({ kind: "photo", photo });
  }
  return out;
}

export function sortPhotos(list: Photo[], key: SortKey, desc: boolean): Photo[] {
  const val = (p: Photo) => photoDate(p, key);
  const out = [...list].sort((a, b) =>
    key === "filename" ? collator.compare(a.filename, b.filename) : val(a) - val(b) || collator.compare(a.filename, b.filename),
  );
  return desc ? out.reverse() : out;
}

export function SortControl({
  value,
  onChange,
}: {
  value: { key: SortKey; desc: boolean };
  onChange: (v: { key: SortKey; desc: boolean }) => void;
}) {
  return (
    <div className="sort-control">
      <select
        aria-label="Sort photos by"
        value={value.key}
        onChange={(e) => onChange({ ...value, key: e.target.value as SortKey })}
      >
        {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
          <option key={k} value={k}>
            {SORT_LABELS[k]}
          </option>
        ))}
      </select>
      <button
        className="icon-btn"
        title={value.desc ? "Descending" : "Ascending"}
        aria-label={value.desc ? "Sort descending" : "Sort ascending"}
        onClick={() => onChange({ ...value, desc: !value.desc })}
      >
        {value.desc ? "↓" : "↑"}
      </button>
    </div>
  );
}

function readSort(): { key: SortKey; desc: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem("yearbook.photoSort") ?? "");
    if (v && v.key in SORT_LABELS) return v;
  } catch {
    /* ignore */
  }
  return { key: "filename", desc: false };
}

export function PhotoPanel({ hidden }: { hidden: boolean }) {
  const { project, photos, openDialog, traySelection: selected, setTraySelection: setSelected } = useStore();
  const dragging = useDnd((s) => s.drag?.photoIds);
  const [sort, setSortState] = useState(readSort);
  const [filter, setFilter] = useState<"all" | "unused" | "used">("all");
  const [ctx, setCtx] = useState<{ id: string; x: number; y: number } | null>(null);
  /** Where a Shift-click extends the selection from. */
  const anchor = useRef<string | null>(null);
  /** The press was a drag, so the click that ends it chooses nothing. */
  const dragged = useRef(false);
  const { columns } = useEditorLayout();
  // Escape leaves Select mode; the page stays usable meanwhile.
  useLayer(() => setSelected(null), { open: !!selected && !hidden, blocks: false });

  const setSort = (v: { key: SortKey; desc: boolean }) => {
    setSortState(v);
    try {
      localStorage.setItem("yearbook.photoSort", JSON.stringify(v));
    } catch {
      /* ignore */
    }
  };

  const used = useMemo(() => usedCounts(project), [project]);
  const list = useMemo(() => {
    const ps = (project?.photoIds ?? []).map((id) => photos.get(id)).filter(Boolean) as Photo[];
    const filtered = ps.filter((p) => (filter === "all" ? true : filter === "used" ? used.has(p.id) : !used.has(p.id)));
    return sortPhotos(filtered, sort.key, sort.desc);
  }, [project, photos, sort, filter, used]);

  if (!project) return null;
  const unusedCount = project.photoIds.filter((id) => !used.has(id)).length;

  // Only what is visible counts: a filter must not hide what gets used.
  const chosen = selected ? list.filter((p) => selected.has(p.id)).map((p) => p.id) : [];
  const everything = chosen.length === list.length && list.length > 0;

  function choose(id: string, extend: boolean) {
    const next = new Set(selected);
    const from = extend && anchor.current ? list.findIndex((p) => p.id === anchor.current) : -1;
    if (from >= 0) {
      const to = list.findIndex((p) => p.id === id);
      for (const p of list.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(p.id);
    } else {
      if (!next.delete(id)) next.add(id);
      anchor.current = id;
    }
    setSelected(next);
  }

  function onClick(e: React.MouseEvent, id: string) {
    if (dragged.current) return;
    // ⌘-click or Shift-click starts choosing without pressing Select first.
    if (selected || e.metaKey || e.ctrlKey || e.shiftKey) choose(id, e.shiftKey);
  }

  function onPointerDown(e: React.PointerEvent, id: string) {
    dragged.current = false;
    const group = selected?.has(id) && chosen.length > 1;
    beginPhotoDrag(e, id, group ? chosen : [id], () => (dragged.current = true));
  }

  async function remove(ids: string[]) {
    if (ids.length && (await removeFromBook(ids))) setSelected(null);
  }

  async function place() {
    const left = await placePhotos(chosen);
    setSelected(left.length ? new Set(left) : null);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!selected) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelected(new Set(list.map((p) => p.id)));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      void remove(chosen);
    }
  }

  return (
    <aside className="photo-panel" hidden={hidden} aria-label="Photos">
      <div className="panel-head">
        {selected ? (
          <>
            <div className="panel-title" aria-live="polite">
              {chosen.length ? `${chosen.length} selected` : "Select photos"}
            </div>
            <button className="btn small" onClick={() => setSelected(null)}>
              Done
            </button>
          </>
        ) : (
          <>
            <div className="panel-title">
              Photos <span className="count">{project.photoIds.length}</span>
            </div>
            <div className="row tight">
              {project.photoIds.length > 0 && (
                <button className="btn small" onClick={() => setSelected(new Set())} title="Select photos to place or remove">
                  Select
                </button>
              )}
              <PopoverButton
                menu
                className="btn small"
                ariaLabel="Add photos"
                title="Add photos"
                label={
                  <>
                    <Icon name="plus" size={16} /> {columns.left >= 240 && "Add"}
                  </>
                }
              >
                <CommandItem id="addPhotos">From Albums and Library…</CommandItem>
                <CommandItem id="importPhotos" />
                {/* iPadOS has no folder picker in Tauri's dialog plugin. */}
                {!isIPad && <CommandItem id="importFolder" />}
              </PopoverButton>
            </div>
          </>
        )}
      </div>
      <div className="panel-controls">
        <SortControl value={sort} onChange={setSort} />
        <Segmented
          className="filter-chips"
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "unused", label: `Unused ${unusedCount}` },
            { value: "used", label: "Used" },
          ]}
        />
      </div>
      {project.photoIds.length === 0 ? (
        <div className="panel-empty">
          <Icon name="image" size={32} />
          <p>Add photos from an album, or import them, then drag them onto the pages.</p>
          <button className="btn small" onClick={() => openDialog("addPhotos")}>
            Add Photos
          </button>
        </div>
      ) : (
        <div className={`photo-grid ${selected ? "selecting" : ""}`} ref={dragSurface} onKeyDown={onKeyDown}>
          {withDateHeaders(list, sort.key).map((item) => {
            if (item.kind !== "photo") {
              return (
                <div key={item.key} className={`date-header ${item.kind}`}>
                  {item.label}
                </div>
              );
            }
            const p = item.photo;
            const n = used.get(p.id) ?? 0;
            return (
              <div
                key={p.id}
                className={`photo-thumb ${n ? "used" : ""} ${dragging?.includes(p.id) ? "dragging" : ""} ${selected?.has(p.id) ? "selected" : ""}`}
                title={`${p.filename}${n ? ` — placed ${n}×` : ""}`}
                {...(selected && {
                  role: "checkbox",
                  "aria-checked": selected.has(p.id),
                  "aria-label": `${p.filename}${n ? ", placed" : ""}`,
                  tabIndex: 0,
                  onKeyDown: (e: React.KeyboardEvent) => {
                    if (e.key !== " " && e.key !== "Enter") return;
                    e.preventDefault();
                    choose(p.id, e.shiftKey);
                  },
                })}
                onPointerDown={(e) => onPointerDown(e, p.id)}
                onClick={(e) => onClick(e, p.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!isDragging() && !selected) setCtx({ id: p.id, x: e.clientX, y: e.clientY });
                }}
                data-photo-id={p.id}
              >
                <img src={thumbUrl(p.id)} alt={p.filename} loading="lazy" draggable={false} />
                {n > 0 && <span className="used-badge">{n > 1 ? `${n}×` : <Icon name="check" size={12} />}</span>}
                {selected && <span className="select-mark">{selected.has(p.id) && <Icon name="check" size={14} />}</span>}
                <span className="photo-name">{p.filename}</span>
              </div>
            );
          })}
        </div>
      )}
      {selected && (
        <div className="panel-foot">
          <button className="btn small" onClick={() => setSelected(new Set(everything ? [] : list.map((p) => p.id)))}>
            {everything ? "Select None" : "Select All"}
          </button>
          <div className="spacer" />
          <button className="btn small" disabled={chosen.length === 0} onClick={place} title="Place on the pages showing">
            Place
          </button>
          <button
            className="icon-btn danger"
            disabled={chosen.length === 0}
            onClick={() => remove(chosen)}
            title="Remove from this book"
            aria-label="Remove from this book"
          >
            <Icon name="trash" size={16} />
          </button>
        </div>
      )}
      {ctx && (
        <Popover menu label="Photo" anchor={ctx} onClose={() => setCtx(null)}>
          <MenuItem onClick={() => void placePhotos([ctx.id])}>Place on Page</MenuItem>
          <MenuItem onClick={() => choose(ctx.id, false)}>Select</MenuItem>
          <MenuSeparator />
          <MenuItem danger onClick={() => remove([ctx.id])}>
            Remove from Book
          </MenuItem>
        </Popover>
      )}
    </aside>
  );
}

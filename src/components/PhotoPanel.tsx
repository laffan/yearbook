import { useMemo, useState } from "react";
import { confirmAction, pickAndImport, thumbUrl } from "../lib/api";
import { beginPhotoDrag, useDnd } from "../lib/dnd";
import { dragSurface, isDragging } from "../lib/drag";
import { useEditorLayout } from "../lib/editorLayout";
import { addToProject, runImport } from "../lib/importPhotos";
import { useLayer } from "../lib/layers";
import { isIPad } from "../lib/platform";
import type { Photo } from "../lib/types";
import { useStore, usedCounts } from "../store";
import { AddPhotosDialog } from "./AddPhotosDialog";
import { Icon, Popover, PopoverButton } from "./ui";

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
  const { project, photos, apply } = useStore();
  const dragging = useDnd((s) => s.drag?.photoId);
  const [sort, setSortState] = useState(readSort);
  const [filter, setFilter] = useState<"all" | "unused" | "used">("all");
  const [addDialog, setAddDialog] = useState(false);
  const [ctx, setCtx] = useState<{ id: string; x: number; y: number } | null>(null);
  /** Photos ticked in Select mode; null outside it. */
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const { columns } = useEditorLayout();
  useLayer(() => setSelected(null), !!selected && !hidden);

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

  async function importFromDisk(folder: boolean) {
    const result = await runImport((onProgress) => pickAndImport(null, { folder, onProgress }));
    if (result) await addToProject(result.ids);
  }

  // Only what is visible counts: a filter must not hide what gets removed.
  const chosen = selected ? list.filter((p) => selected.has(p.id)).map((p) => p.id) : [];
  const toggle = (id: string) => {
    const s = new Set(selected);
    if (!s.delete(id)) s.add(id);
    setSelected(s);
  };

  async function removePhotos(ids: string[]) {
    const placed = ids.filter((id) => used.has(id)).length;
    const question =
      ids.length === 1
        ? "This photo is placed in the book. Remove it from the pages too?"
        : `${placed} of these ${ids.length} photos ${placed === 1 ? "is" : "are"} placed in the book. Remove ${placed === 1 ? "it" : "them"} from the pages too?`;
    if (placed && !(await confirmAction(question, "Remove"))) return;
    if (await apply([{ op: "removePhotos", photoIds: ids }])) setSelected(null);
  }

  return (
    <aside className="photo-panel" hidden={hidden}>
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
                <button className="btn small" onClick={() => setSelected(new Set())} title="Select photos to remove">
                  Select
                </button>
              )}
              <PopoverButton
                menu
                className="btn small primary"
                ariaLabel="Add photos"
                label={
                  <>
                    <Icon name="plus" size={16} /> {columns.left >= 240 && "Add"}
                  </>
                }
              >
                <button role="menuitem" onClick={() => setAddDialog(true)}>
                  From albums & library…
                </button>
                <button role="menuitem" onClick={() => importFromDisk(false)}>
                  Import files…
                </button>
                {/* iPadOS has no folder picker in Tauri's dialog plugin. */}
                {!isIPad && (
                  <button role="menuitem" onClick={() => importFromDisk(true)}>
                    Import a folder…
                  </button>
                )}
              </PopoverButton>
            </div>
          </>
        )}
      </div>
      <div className="panel-controls">
        <SortControl value={sort} onChange={setSort} />
        <div className="filter-chips" role="radiogroup" aria-label="Filter photos">
          {(["all", "unused", "used"] as const).map((f) => (
            <button key={f} role="radio" aria-checked={filter === f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>
              {f === "all" ? "All" : f === "unused" ? `Unused ${unusedCount}` : "Used"}
            </button>
          ))}
        </div>
      </div>
      {project.photoIds.length === 0 ? (
        <div className="panel-empty">
          <Icon name="image" size={32} />
          <p>Add photos from an album or import them from disk, then drag them onto the pages.</p>
          <button className="btn small" onClick={() => setAddDialog(true)}>
            Add photos
          </button>
        </div>
      ) : (
        <div className="photo-grid" ref={dragSurface}>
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
                className={`photo-thumb ${n ? "used" : ""} ${dragging === p.id ? "dragging" : ""} ${selected?.has(p.id) ? "selected" : ""}`}
                title={`${p.filename}${n ? ` — placed ${n}×` : ""}`}
                {...(selected
                  ? {
                      role: "checkbox",
                      "aria-checked": selected.has(p.id),
                      "aria-label": p.filename,
                      tabIndex: 0,
                      onClick: () => toggle(p.id),
                      onKeyDown: (e: React.KeyboardEvent) => {
                        if (e.key !== " " && e.key !== "Enter") return;
                        e.preventDefault();
                        toggle(p.id);
                      },
                    }
                  : { onPointerDown: (e: React.PointerEvent) => beginPhotoDrag(e, p.id) })}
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
          <button className="btn small ghost" onClick={() => setSelected(new Set(chosen.length === list.length ? [] : list.map((p) => p.id)))}>
            {chosen.length === list.length && list.length > 0 ? "Select none" : "Select all"}
          </button>
          <div className="spacer" />
          <button className="btn small danger" disabled={chosen.length === 0} onClick={() => removePhotos(chosen)} title="Remove from this project">
            <Icon name="trash" size={16} /> Remove
          </button>
        </div>
      )}
      {ctx && (
        <Popover
          menu
          className="floating"
          style={{ left: Math.min(ctx.x, window.innerWidth - 210), top: Math.min(ctx.y, window.innerHeight - 60) }}
          onClose={() => setCtx(null)}
        >
          <button role="menuitem" onClick={() => removePhotos([ctx.id])}>
            Remove from project
          </button>
        </Popover>
      )}
      {addDialog && <AddPhotosDialog onClose={() => setAddDialog(false)} />}
    </aside>
  );
}

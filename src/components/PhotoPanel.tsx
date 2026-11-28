import { useMemo, useState } from "react";
import { pickAndImport, thumbUrl } from "../lib/api";
import { beginPhotoDrag, useDnd } from "../lib/dnd";
import type { Photo } from "../lib/types";
import { useStore, usedCounts } from "../store";
import { AddPhotosDialog } from "./AddPhotosDialog";
import { Icon } from "./ui";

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

export function PhotoPanel() {
  const { project, photos, apply, refreshLibrary, toast, setBusy } = useStore();
  const dragging = useDnd((s) => s.drag?.photoId);
  const [sort, setSortState] = useState(readSort);
  const [filter, setFilter] = useState<"all" | "unused" | "used">("all");
  const [menu, setMenu] = useState(false);
  const [addDialog, setAddDialog] = useState(false);
  const [ctx, setCtx] = useState<{ id: string; x: number; y: number } | null>(null);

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
    setMenu(false);
    const report = await pickAndImport(null, {
      folder,
      onProgress: (d, t) => setBusy({ message: `Importing photos (${d}/${t})`, progress: t ? d / t : 0 }),
    }).finally(() => setBusy(null));
    if (!report) return;
    await refreshLibrary();
    const ids = [...report.imported.map((p) => p.id), ...report.existing];
    if (ids.length) await apply([{ op: "addPhotos", photoIds: ids }]);
    toast(`Added ${ids.length} photo(s)`, "success");
    if (report.errors.length) toast(`${report.errors.length} file(s) failed: ${report.errors[0].message}`, "error");
  }

  return (
    <aside className="photo-panel" onClick={() => setCtx(null)}>
      <div className="panel-head">
        <div className="panel-title">
          Photos <span className="count">{project.photoIds.length}</span>
        </div>
        <div className="add-wrap">
          <button className="btn small primary" onClick={() => setMenu(!menu)} aria-haspopup="menu">
            <Icon name="plus" size={16} /> Add
          </button>
          {menu && (
            <div className="menu" role="menu" onMouseLeave={() => setMenu(false)}>
              <button role="menuitem" onClick={() => { setMenu(false); setAddDialog(true); }}>
                From albums & library…
              </button>
              <button role="menuitem" onClick={() => importFromDisk(false)}>
                Import files…
              </button>
              <button role="menuitem" onClick={() => importFromDisk(true)}>
                Import a folder…
              </button>
            </div>
          )}
        </div>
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
        <div className="photo-grid">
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
                className={`photo-thumb ${n ? "used" : ""} ${dragging === p.id ? "dragging" : ""}`}
                title={`${p.filename}${n ? ` — placed ${n}×` : ""}`}
                onPointerDown={(e) => beginPhotoDrag(e, p.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCtx({ id: p.id, x: e.clientX, y: e.clientY });
                }}
                data-photo-id={p.id}
              >
                <img src={thumbUrl(p.id)} alt={p.filename} loading="lazy" draggable={false} />
                {n > 0 && <span className="used-badge">{n > 1 ? `${n}×` : <Icon name="check" size={12} />}</span>}
                <span className="photo-name">{p.filename}</span>
              </div>
            );
          })}
        </div>
      )}
      {ctx && (
        <div className="menu floating" style={{ left: ctx.x, top: ctx.y }}>
          <button
            onClick={async () => {
              const id = ctx.id;
              setCtx(null);
              if (used.has(id) && !confirm("This photo is placed in the book. Remove it from the pages too?")) return;
              await apply([{ op: "removePhotos", photoIds: [id] }]);
            }}
          >
            Remove from project
          </button>
        </div>
      )}
      {addDialog && <AddPhotosDialog onClose={() => setAddDialog(false)} />}
    </aside>
  );
}

import { useMemo, useState } from "react";
import { pickAndImport, thumbUrl } from "../lib/api";
import type { Photo } from "../lib/types";
import { useStore } from "../store";
import { sortPhotos } from "./PhotoPanel";
import { Icon, Modal, Segmented } from "./ui";

export function AddPhotosDialog({ onClose }: { onClose: () => void }) {
  const { library, photos, project, apply, refreshLibrary, toast, setBusy } = useStore();
  const [tab, setTab] = useState<"albums" | "library">(library.albums.length ? "albums" : "library");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const inProject = useMemo(() => new Set(project?.photoIds ?? []), [project]);
  const all = useMemo(() => sortPhotos(library.photos, "filename", false), [library]);

  async function addIds(ids: string[]) {
    const fresh = ids.filter((id) => !inProject.has(id));
    if (fresh.length) await apply([{ op: "addPhotos", photoIds: fresh }]);
    toast(fresh.length ? `Added ${fresh.length} photo(s)` : "Those photos are already in this project", "success");
  }

  return (
    <Modal
      title="Add photos to this book"
      wide
      onClose={onClose}
      footer={
        <>
          <button
            className="btn"
            onClick={async () => {
              const report = await pickAndImport(null, {
                onProgress: (d, t) => setBusy({ message: `Importing photos (${d}/${t})`, progress: t ? d / t : 0 }),
              }).finally(() => setBusy(null));
              if (!report) return;
              await refreshLibrary();
              await addIds([...report.imported.map((p) => p.id), ...report.existing]);
              onClose();
            }}
          >
            <Icon name="folder" /> Import from disk…
          </button>
          <div className="spacer" />
          {tab === "library" && (
            <button
              className="btn primary"
              disabled={selected.size === 0}
              onClick={async () => {
                await addIds([...selected]);
                onClose();
              }}
            >
              Add {selected.size || ""} selected
            </button>
          )}
        </>
      }
    >
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "albums", label: "Albums" },
          { value: "library", label: `All photos (${library.photos.length})` },
        ]}
      />
      {tab === "albums" ? (
        <div className="album-list">
          {library.albums.length === 0 && <p className="hint">No albums yet. Create albums on the projects screen, or import from disk.</p>}
          {library.albums.map((a) => {
            const missing = a.photoIds.filter((id) => !inProject.has(id)).length;
            return (
              <div key={a.id} className="album-row">
                <div className="album-row-thumbs">
                  {a.photoIds.slice(0, 5).map((id) => (
                    <img key={id} src={thumbUrl(id)} alt="" draggable={false} />
                  ))}
                </div>
                <div className="album-row-meta">
                  <strong>{a.name}</strong>
                  <small>
                    {a.photoIds.length} photos{missing < a.photoIds.length ? ` · ${a.photoIds.length - missing} already added` : ""}
                  </small>
                </div>
                <button
                  className="btn small"
                  disabled={missing === 0}
                  onClick={async () => {
                    await addIds(a.photoIds);
                    onClose();
                  }}
                >
                  {missing === 0 ? "Added" : `Add ${missing}`}
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="picker-grid">
          {all.map((p: Photo) => {
            const already = inProject.has(p.id);
            const on = selected.has(p.id);
            return (
              <button
                key={p.id}
                className={`picker-item ${on ? "selected" : ""} ${already ? "already" : ""}`}
                disabled={already}
                onClick={() => {
                  const s = new Set(selected);
                  if (on) s.delete(p.id);
                  else s.add(p.id);
                  setSelected(s);
                }}
                title={p.filename}
              >
                <img src={thumbUrl(photos.get(p.id)?.id ?? p.id)} alt={p.filename} loading="lazy" draggable={false} />
                {already && <span className="picker-tag">in book</span>}
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

import { useMemo, useState } from "react";
import { pickAndImport, thumbUrl } from "../lib/api";
import { addToProject, photoCount, runImport } from "../lib/importPhotos";
import { isIPad } from "../lib/platform";
import type { Photo } from "../lib/types";
import { useStore } from "../store";
import { sortPhotos } from "./PhotoPanel";
import { Icon, Modal, Segmented } from "./ui";

export function AddPhotosDialog({ onClose }: { onClose: () => void }) {
  const { library, photos, project } = useStore();
  const [tab, setTab] = useState<"albums" | "library">(library.albums.length ? "albums" : "library");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const inProject = useMemo(() => new Set(project?.photoIds ?? []), [project]);
  const all = useMemo(() => sortPhotos(library.photos, "filename", false), [library]);

  /** Add to the book and close, or stay open when nothing could be added. */
  async function add(ids: string[]) {
    if (await addToProject(ids)) onClose();
  }

  return (
    <Modal
      title="Add Photos"
      wide
      onClose={onClose}
      footer={
        <>
          <button
            className="btn"
            onClick={async () => {
              const result = await runImport((onProgress) => pickAndImport(null, { onProgress }));
              if (result) await add(result.ids);
            }}
          >
            <Icon name={isIPad ? "image" : "folder"} /> {isIPad ? "Import from Photos…" : "Import Photos…"}
          </button>
          <div className="spacer" />
          {tab === "library" && (
            <button
              className="btn primary"
              disabled={selected.size === 0}
              onClick={() => add([...selected])}
            >
              {selected.size ? `Add ${photoCount(selected.size)}` : "Add"}
            </button>
          )}
        </>
      }
    >
      <Segmented
        label="Choose from"
        value={tab}
        onChange={setTab}
        options={[
          { value: "albums", label: "Albums" },
          { value: "library", label: `All photos (${library.photos.length})` },
        ]}
      />
      {tab === "albums" ? (
        <div className="album-list">
          {library.albums.length === 0 && <p className="hint">No albums yet. Make one from the list of books, or import photos below.</p>}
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
                    {photoCount(a.photoIds.length)}{missing < a.photoIds.length ? ` · ${a.photoIds.length - missing} already added` : ""}
                  </small>
                </div>
                <button
                  className="btn small"
                  disabled={missing === 0}
                  onClick={() => add(a.photoIds)}
                >
                  {a.photoIds.length === 0 ? "Empty" : missing === 0 ? "Added" : `Add ${missing}`}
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
                aria-pressed={on}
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

import { useEffect, useMemo, useState } from "react";
import { call, importPaths, onFileDrop, pickAndImport, thumbUrl } from "../lib/api";
import type { Photo } from "../lib/types";
import { useStore } from "../store";
import { sortPhotos, SortControl, withDateHeaders, type SortKey } from "./PhotoPanel";
import { Icon } from "./ui";

export function AlbumView({ albumId }: { albumId: string }) {
  const { library, photos, go, refreshLibrary, toast, setBusy } = useStore();
  const album = library.albums.find((a) => a.id === albumId);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "filename", desc: false });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [name, setName] = useState(album?.name ?? "");

  useEffect(() => setName(album?.name ?? ""), [album?.name]);

  const list = useMemo(() => {
    const ps = (album?.photoIds ?? []).map((id) => photos.get(id)).filter(Boolean) as Photo[];
    return sortPhotos(ps, sort.key, sort.desc);
  }, [album, photos, sort]);

  async function doImport(folder: boolean) {
    const report = await pickAndImport(albumId, {
      folder,
      onProgress: (d, t) => setBusy({ message: `Importing photos (${d}/${t})`, progress: t ? d / t : 0 }),
    }).finally(() => setBusy(null));
    await refreshLibrary();
    if (report) {
      toast(`Imported ${report.imported.length} new, ${report.existing.length} already in library`, "success");
      if (report.errors.length) toast(`${report.errors.length} file(s) could not be imported: ${report.errors[0].message}`, "error");
    }
  }

  useEffect(() => {
    let unlisten = () => {};
    void onFileDrop(async (paths) => {
      setBusy({ message: "Importing dropped photos", progress: 0 });
      await importPaths(paths, albumId, (d, t) => setBusy({ message: `Importing photos (${d}/${t})`, progress: t ? d / t : 0 })).finally(() =>
        setBusy(null),
      );
      await refreshLibrary();
    }).then((u) => (unlisten = u));
    return () => unlisten();
  }, [albumId, refreshLibrary, setBusy]);

  if (!album) {
    return (
      <div className="album-view">
        <button className="btn" onClick={() => go({ name: "home" })}>
          <Icon name="back" /> Back
        </button>
        <p>Album not found.</p>
      </div>
    );
  }

  return (
    <div className="album-view">
      <header className="album-header">
        <button className="btn ghost" onClick={() => go({ name: "home" })}>
          <Icon name="back" /> Projects & albums
        </button>
        <input
          className="title-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={async () => {
            if (name.trim() && name !== album.name) {
              await call("album.rename", { albumId, name: name.trim() });
              await refreshLibrary();
            }
          }}
          aria-label="Album name"
        />
        <span className="muted">{album.photoIds.length} photos</span>
        <div className="spacer" />
        <SortControl value={sort} onChange={setSort} />
        <button className="btn" onClick={() => doImport(true)}>
          <Icon name="folder" /> Import folder
        </button>
        <button className="btn primary" onClick={() => doImport(false)}>
          <Icon name="plus" /> Import photos
        </button>
      </header>
      {selected.size > 0 && (
        <div className="selection-bar">
          {selected.size} selected
          <button
            className="btn"
            onClick={async () => {
              await call("album.removePhotos", { albumId, photoIds: [...selected] });
              setSelected(new Set());
              await refreshLibrary();
            }}
          >
            Remove from album
          </button>
          <button className="btn ghost" onClick={() => setSelected(new Set())}>
            Clear
          </button>
        </div>
      )}
      {list.length === 0 ? (
        <div className="empty-state">
          <Icon name="image" size={40} />
          <p>No photos yet. Import photos or drop files here. Photos are copied into Yearbook's library.</p>
        </div>
      ) : (
        <div className="album-grid">
          {withDateHeaders(list, sort.key).map((item) => {
            if (item.kind !== "photo") {
              return (
                <div key={item.key} className={`date-header ${item.kind}`}>
                  {item.label}
                </div>
              );
            }
            const p = item.photo;
            return (
            <button
              key={p.id}
              className={`album-photo ${selected.has(p.id) ? "selected" : ""}`}
              onClick={() => {
                const s = new Set(selected);
                if (s.has(p.id)) s.delete(p.id);
                else s.add(p.id);
                setSelected(s);
              }}
              title={p.filename}
            >
              <img src={thumbUrl(p.id)} alt={p.filename} loading="lazy" draggable={false} />
              <span className="photo-name">{p.filename}</span>
            </button>
            );
          })}
        </div>
      )}
      <div className="album-footer">
        <button
          className="btn danger ghost"
          onClick={async () => {
            if (!confirm(`Delete the album “${album.name}”? The photos stay in the library.`)) return;
            await call("album.delete", { albumId });
            await refreshLibrary();
            go({ name: "home" });
          }}
        >
          <Icon name="trash" /> Delete album
        </button>
      </div>
    </div>
  );
}

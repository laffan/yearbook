import { useCallback, useEffect, useMemo, useState } from "react";
import { call, confirmAction, importPaths, onFileDrop, pickAndImport, thumbUrl, type ImportProgress } from "../lib/api";
import { photoCount, runImport } from "../lib/importPhotos";
import { isIPad } from "../lib/platform";
import type { ImportReport, Photo } from "../lib/types";
import { useStore } from "../store";
import { sortPhotos, SortControl, withDateHeaders, type SortKey } from "./PhotoPanel";
import { Icon } from "./ui";

export function AlbumView({ albumId }: { albumId: string }) {
  const { library, photos, go, refreshLibrary, toast } = useStore();
  const album = library.albums.find((a) => a.id === albumId);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "filename", desc: false });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [name, setName] = useState(album?.name ?? "");

  useEffect(() => setName(album?.name ?? ""), [album?.name]);

  const list = useMemo(() => {
    const ps = (album?.photoIds ?? []).map((id) => photos.get(id)).filter(Boolean) as Photo[];
    return sortPhotos(ps, sort.key, sort.desc);
  }, [album, photos, sort]);

  const importInto = useCallback(
    async (job: (onProgress: ImportProgress) => Promise<ImportReport | null>) => {
      const r = await runImport(job);
      if (!r || r.ids.length === 0) return;
      toast(`Imported ${photoCount(r.added)}${r.existing ? `, ${r.existing} already in the library` : ""}`, "success");
    },
    [toast],
  );
  const doImport = (folder: boolean) => importInto((onProgress) => pickAndImport(albumId, { folder, onProgress }));

  useEffect(() => {
    let unlisten = () => {};
    void onFileDrop((paths) => void importInto((onProgress) => importPaths(paths, albumId, onProgress))).then((u) => (unlisten = u));
    return () => unlisten();
  }, [albumId, importInto]);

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
        {!isIPad && (
          <button className="btn" onClick={() => doImport(true)}>
            <Icon name="folder" /> Import folder
          </button>
        )}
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
            if (!(await confirmAction(`Delete the album “${album.name}”? The photos stay in the library.`, "Delete"))) return;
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

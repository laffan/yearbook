import { useEffect, useMemo, useState } from "react";
import { attempt, importPhotos, removeFromAlbum, reportAlbumImport } from "../lib/actions";
import { call, confirmAction, importPaths, onFileDrop, thumbUrl } from "../lib/api";
import { photoCount, runImport } from "../lib/importPhotos";
import { isIPad, windowBar } from "../lib/platform";
import type { Photo } from "../lib/types";
import { useStore } from "../store";
import { sortPhotos, SortControl, withDateHeaders, type SortKey } from "./PhotoPanel";
import { Icon } from "./ui";

export function AlbumView({ albumId }: { albumId: string }) {
  const { library, photos, go, refreshLibrary } = useStore();
  const album = library.albums.find((a) => a.id === albumId);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "filename", desc: false });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [name, setName] = useState(album?.name ?? "");

  useEffect(() => setName(album?.name ?? ""), [album?.name]);

  const list = useMemo(() => {
    const ps = (album?.photoIds ?? []).map((id) => photos.get(id)).filter(Boolean) as Photo[];
    return sortPhotos(ps, sort.key, sort.desc);
  }, [album, photos, sort]);

  // Files dropped from Finder go into the album.
  useEffect(() => {
    let unlisten = () => {};
    void onFileDrop(async (paths) => {
      const r = await runImport((onProgress) => importPaths(paths, albumId, onProgress));
      if (r?.ids.length) reportAlbumImport(r);
    }).then((u) => (unlisten = u));
    return () => unlisten();
  }, [albumId]);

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
      <header className="album-header" {...windowBar}>
        <button className="btn" onClick={() => go({ name: "home" })} title="All books and albums">
          <Icon name="back" /> Books
        </button>
        <input
          className="title-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={async () => {
            if (name.trim() && name !== album.name) {
              await attempt(call("album.rename", { albumId, name: name.trim() }));
              await refreshLibrary();
            }
          }}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          aria-label="Album name"
        />
        <span className="muted">{photoCount(album.photoIds.length)}</span>
        <div className="spacer" />
        <SortControl value={sort} onChange={setSort} />
        {!isIPad && (
          <button className="btn" onClick={() => importPhotos(true)}>
            <Icon name="folder" /> Import Folder…
          </button>
        )}
        <button className="btn primary" onClick={() => importPhotos()}>
          <Icon name="plus" /> {isIPad ? "Import from Photos…" : "Import Photos…"}
        </button>
      </header>
      {selected.size > 0 && (
        <div className="selection-bar">
          {selected.size} selected
          <button
            className="btn"
            onClick={async () => {
              const ids = [...selected];
              setSelected(new Set());
              await removeFromAlbum(albumId, ids);
            }}
          >
            Remove from Album
          </button>
          <button className="btn ghost" onClick={() => setSelected(new Set())}>
            Select None
          </button>
        </div>
      )}
      {list.length === 0 ? (
        <div className="empty-state">
          <Icon name="image" size={40} />
          <p>
            No photos yet. {isIPad ? "Import some from Photos." : "Import some, or drop files here."} They are copied into Yearbook's library.
          </p>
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
              aria-pressed={selected.has(p.id)}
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
            await attempt(call("album.delete", { albumId }));
            await refreshLibrary();
            go({ name: "home" });
          }}
        >
          <Icon name="trash" /> Delete Album…
        </button>
      </div>
    </div>
  );
}

import { useState } from "react";
import { attempt } from "../lib/actions";
import { call, confirmAction, pickAndImport, thumbUrl } from "../lib/api";
import { fmtLength } from "../lib/geometry";
import { photoCount, runImport } from "../lib/importPhotos";
import { isIPad, windowBar } from "../lib/platform";
import type { Album } from "../lib/types";
import { useStore } from "../store";
import { Icon, MenuItem, MenuSeparator, Modal, PopoverButton } from "./ui";

function timeAgo(ms: number): string {
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}

export function Home() {
  const { projects, library, openProject, go, units, refreshLibrary, refreshProjects, toast, blurb, dialog, openDialog } = useStore();
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const productName = (id?: string | null) => blurb?.products.find((p) => p.id === id)?.name;

  async function createAlbum(name: string, importNow: boolean) {
    const album = await attempt(call<Album>("album.create", { name }));
    if (!album) return;
    await refreshLibrary();
    openDialog(null);
    if (importNow) {
      const r = await runImport((onProgress) => pickAndImport(album.id, { onProgress }));
      if (r?.ids.length) toast(`Imported ${photoCount(r.ids.length)}`, "success");
    }
    go({ name: "album", albumId: album.id });
  }

  /** Do something to the list of books, and show it. */
  const change = (work: Promise<unknown>) => void attempt(work).then(refreshProjects);

  function rename() {
    if (!renaming?.name.trim()) return;
    setRenaming(null);
    change(call("project.apply", { projectId: renaming.id, ops: [{ op: "rename", name: renaming.name.trim() }] }));
  }

  return (
    <div className="home">
      <header className="home-header" {...windowBar}>
        <div className="brand">
          <Icon name="book" size={22} /> Yearbook
        </div>
      </header>

      <section className="home-section">
        <div className="section-head">
          <h1>Books</h1>
          <button className="btn primary" onClick={() => openDialog("newBook")}>
            <Icon name="plus" /> New Book
          </button>
        </div>
        {projects.length === 0 && (
          <div className="empty-state">
            <Icon name="book" size={40} />
            <p>No books yet. Make one with New Book; you can add the photos now or later.</p>
          </div>
        )}
        <div className="card-grid">
          {projects.map((p) => (
            <div key={p.id} className="card project-card">
              <button className="card-open" onClick={() => openProject(p.id)}>
                <span className="card-cover">
                  {p.previewPhotoId ? <img src={thumbUrl(p.previewPhotoId)} alt="" draggable={false} /> : <Icon name="book" size={32} />}
                </span>
                <span className="card-meta">
                  <span className="card-title">{p.name}</span>
                  <span className="card-sub">
                    {p.target === "blurb" ? productName(p.product) ?? "Blurb" : `Print yourself · ${fmtLength(p.width, units, 2)} × ${fmtLength(p.height, units, 2)}`}
                  </span>
                  <span className="card-sub">
                    {p.pageCount} pages · edited {timeAgo(p.updatedAt)}
                  </span>
                </span>
              </button>
              <PopoverButton menu className="icon-btn card-menu-btn" ariaLabel={`Actions for ${p.name}`} label={<Icon name="more" />}>
                <MenuItem onClick={() => setRenaming({ id: p.id, name: p.name })}>Rename…</MenuItem>
                <MenuItem onClick={() => change(call("project.duplicate", { projectId: p.id }))}>Duplicate</MenuItem>
                <MenuSeparator />
                <MenuItem
                  danger
                  onClick={async () => {
                    if (await confirmAction(`Delete the book “${p.name}”? This cannot be undone.`, "Delete")) {
                      change(call("project.delete", { projectId: p.id }));
                    }
                  }}
                >
                  Delete…
                </MenuItem>
              </PopoverButton>
            </div>
          ))}
        </div>
      </section>

      <section className="home-section">
        <div className="section-head">
          <h1>Albums</h1>
          <button className="btn" onClick={() => openDialog("newAlbum")}>
            <Icon name="plus" /> New Album
          </button>
        </div>
        {library.albums.length === 0 && (
          <p className="empty-hint">Albums hold the photos you want to use. Create one and import photos into it — they are copied into Yearbook's library.</p>
        )}
        <div className="card-grid albums">
          {library.albums.map((a) => (
            <button key={a.id} className="card album-card" onClick={() => go({ name: "album", albumId: a.id })}>
              <div className="album-mosaic">
                {a.photoIds.length === 0 ? (
                  <Icon name="image" size={28} />
                ) : (
                  <div className="album-mosaic-grid">
                    {a.photoIds.slice(0, 4).map((id) => (
                      <img key={id} src={thumbUrl(id)} alt="" draggable={false} />
                    ))}
                  </div>
                )}
              </div>
              <div className="card-meta">
                <div className="card-title">{a.name}</div>
                <div className="card-sub">{photoCount(a.photoIds.length)}</div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {dialog === "newAlbum" && <NewAlbumDialog onClose={() => openDialog(null)} onCreate={createAlbum} />}
      {renaming && (
        <Modal
          title="Rename Book"
          onClose={() => setRenaming(null)}
          footer={
            <button
              className="btn primary"
              disabled={!renaming.name.trim()}
              onClick={rename}
            >
              Rename
            </button>
          }
        >
          <input
            className="text-input"
            autoFocus
            aria-label="Book title"
            value={renaming.name}
            onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && rename()}
          />
        </Modal>
      )}
    </div>
  );
}

function NewAlbumDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string, importNow: boolean) => void }) {
  const [name, setName] = useState("");
  return (
    <Modal
      title="New Album"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={() => onCreate(name || "New album", false)}>
            Create Empty
          </button>
          <button className="btn primary" onClick={() => onCreate(name || "New album", true)}>
            {isIPad ? "Create and Import from Photos…" : "Create and Import Photos…"}
          </button>
        </>
      }
    >
      <label className="field">
        <span>Album name</span>
        <input
          className="text-input"
          autoFocus
          placeholder="Summer 2026"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onCreate(name || "New album", false)}
        />
      </label>
    </Modal>
  );
}

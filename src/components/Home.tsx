import { useState } from "react";
import { call, pickAndImport, thumbUrl } from "../lib/api";
import { fmtLength } from "../lib/geometry";
import type { Album } from "../lib/types";
import { useStore } from "../store";
import { NewProjectDialog } from "./NewProjectDialog";
import { Icon, Modal } from "./ui";

function timeAgo(ms: number): string {
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}

export function Home() {
  const { projects, library, openProject, go, units, refreshLibrary, refreshProjects, toast, setBusy, blurb } =
    useStore();
  const [newProject, setNewProject] = useState(false);
  const [newAlbum, setNewAlbum] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const productName = (id?: string | null) => blurb?.products.find((p) => p.id === id)?.name;

  async function createAlbum(name: string, importNow: boolean) {
    const album = await call<Album>("album.create", { name });
    await refreshLibrary();
    setNewAlbum(false);
    if (importNow) {
      const report = await pickAndImport(album.id, {
        onProgress: (d, t) => setBusy({ message: `Importing photos (${d}/${t})`, progress: t ? d / t : 0 }),
      }).finally(() => setBusy(null));
      await refreshLibrary();
      if (report) toast(`Imported ${report.imported.length} photo(s)`, "success");
    }
    go({ name: "album", albumId: album.id });
  }

  return (
    <div className="home">
      <header className="home-header">
        <div className="brand">
          <Icon name="book" size={22} /> Yearbook
        </div>
      </header>

      <section className="home-section">
        <div className="section-head">
          <h1>Projects</h1>
          <button className="btn primary" onClick={() => setNewProject(true)}>
            <Icon name="plus" /> New project
          </button>
        </div>
        <div className="card-grid">
          <button className="card new-card" onClick={() => setNewProject(true)}>
            <Icon name="plus" size={28} />
            <span>New photo book</span>
          </button>
          {projects.map((p) => (
            <div key={p.id} className="card project-card" onClick={() => openProject(p.id)} role="button" tabIndex={0}>
              <div className="card-cover">
                {p.previewPhotoId ? <img src={thumbUrl(p.previewPhotoId)} alt="" draggable={false} /> : <Icon name="book" size={32} />}
              </div>
              <div className="card-meta">
                <div className="card-title">{p.name}</div>
                <div className="card-sub">
                  {p.target === "blurb" ? productName(p.product) ?? "Blurb" : `Print yourself · ${fmtLength(p.width, units, 2)} × ${fmtLength(p.height, units, 2)}`}
                </div>
                <div className="card-sub">
                  {p.pageCount} pages · edited {timeAgo(p.updatedAt)}
                </div>
              </div>
              <button
                className="icon-btn card-menu-btn"
                aria-label="Project actions"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenu(menu === p.id ? null : p.id);
                }}
              >
                <Icon name="more" />
              </button>
              {menu === p.id && (
                <div className="menu" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => { setRenaming({ id: p.id, name: p.name }); setMenu(null); }}>Rename</button>
                  <button
                    onClick={async () => {
                      setMenu(null);
                      await call("project.duplicate", { projectId: p.id });
                      await refreshProjects();
                    }}
                  >
                    Duplicate
                  </button>
                  <button
                    className="danger"
                    onClick={async () => {
                      setMenu(null);
                      if (!confirm(`Delete “${p.name}”? This cannot be undone.`)) return;
                      await call("project.delete", { projectId: p.id });
                      await refreshProjects();
                    }}
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="home-section">
        <div className="section-head">
          <h1>Albums</h1>
          <button className="btn" onClick={() => setNewAlbum(true)}>
            <Icon name="plus" /> New album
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
                <div className="card-sub">{a.photoIds.length} photos</div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {newProject && <NewProjectDialog onClose={() => setNewProject(false)} />}
      {newAlbum && <NewAlbumDialog onClose={() => setNewAlbum(false)} onCreate={createAlbum} />}
      {renaming && (
        <Modal
          title="Rename project"
          onClose={() => setRenaming(null)}
          footer={
            <button
              className="btn primary"
              onClick={async () => {
                const r = renaming;
                setRenaming(null);
                await call("project.apply", { projectId: r.id, ops: [{ op: "rename", name: r.name }] });
                await refreshProjects();
              }}
            >
              Save
            </button>
          }
        >
          <input className="text-input" autoFocus value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} />
        </Modal>
      )}
    </div>
  );
}

function NewAlbumDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string, importNow: boolean) => void }) {
  const [name, setName] = useState("");
  return (
    <Modal
      title="New album"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={() => onCreate(name || "New album", false)}>
            Create empty
          </button>
          <button className="btn primary" onClick={() => onCreate(name || "New album", true)}>
            Create and import photos…
          </button>
        </>
      }
    >
      <label className="field">
        <span>Album name</span>
        <input className="text-input" autoFocus placeholder="Summer 2026" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
    </Modal>
  );
}

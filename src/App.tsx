import { useEffect, useState } from "react";
import { initApi } from "./lib/api";
import { loadFonts } from "./lib/fonts";
import { listenForShortcuts } from "./lib/commands";
import { installMenuBar } from "./lib/menuBar";
import { setWindowTitle, trackWindowControls } from "./lib/platform";
import { useDnd } from "./lib/dnd";
import { thumbUrl } from "./lib/api";
import { useStore } from "./store";
import { AlbumView } from "./components/AlbumView";
import { Editor } from "./components/Editor";
import { Home } from "./components/Home";
import { NewProjectDialog } from "./components/NewProjectDialog";
import { ProgressOverlay, Toasts } from "./components/ui";

function DragGhost() {
  const drag = useDnd((s) => s.drag);
  if (!drag) return null;
  return (
    <div className="drag-ghost" style={{ left: drag.x, top: drag.y }}>
      <img src={thumbUrl(drag.photoId)} alt="" draggable={false} />
      {drag.photoIds.length > 1 && <span className="count">{drag.photoIds.length}</span>}
    </div>
  );
}

export default function App() {
  const { ready, view, init, toasts, dismissToast, busy, dialog, openDialog } = useStore();
  const title = useStore(({ view, project, library }) =>
    view.name === "editor" ? project?.name : view.name === "album" ? library.albums.find((a) => a.id === view.albumId)?.name : undefined,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    initApi()
      .then(() => Promise.all([init(), loadFonts()]))
      .catch((e) => setError(String(e?.message ?? e)));
  }, [init]);

  useEffect(() => trackWindowControls(), []);
  useEffect(() => setWindowTitle(title ?? "Yearbook"), [title]);
  // Once there is something for the commands to act on.
  useEffect(() => {
    if (!ready) return;
    const stop = [listenForShortcuts(), installMenuBar()];
    return () => stop.forEach((fn) => fn());
  }, [ready]);

  if (error) {
    return (
      <div className="fatal">
        <h1>Yearbook could not start</h1>
        <p>{error}</p>
        <p className="hint">In a browser, start the API first: <code>npm run api</code></p>
      </div>
    );
  }
  if (!ready) return <div className="loading">Loading…</div>;

  return (
    <>
      {view.name === "home" && <Home />}
      {view.name === "album" && <AlbumView albumId={view.albumId} />}
      {view.name === "editor" && <Editor />}
      {dialog === "newBook" && <NewProjectDialog onClose={() => openDialog(null)} />}
      <DragGhost />
      <Toasts toasts={toasts} onDismiss={dismissToast} />
      {busy && <ProgressOverlay message={busy.message} progress={busy.progress} />}
    </>
  );
}

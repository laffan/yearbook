import { useEffect, useState } from "react";
import { initApi } from "./lib/api";
import { loadFonts } from "./lib/fonts";
import { trackWindowControls } from "./lib/platform";
import { useDnd } from "./lib/dnd";
import { thumbUrl } from "./lib/api";
import { useStore } from "./store";
import { AlbumView } from "./components/AlbumView";
import { Editor } from "./components/Editor";
import { Home } from "./components/Home";
import { ProgressOverlay, Toasts } from "./components/ui";

function DragGhost() {
  const drag = useDnd((s) => s.drag);
  if (!drag) return null;
  return (
    <div className="drag-ghost" style={{ left: drag.x, top: drag.y }}>
      <img src={thumbUrl(drag.photoId)} alt="" draggable={false} />
    </div>
  );
}

export default function App() {
  const { ready, view, init, toasts, busy } = useStore();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    initApi()
      .then(() => Promise.all([init(), loadFonts()]))
      .catch((e) => setError(String(e?.message ?? e)));
  }, [init]);

  useEffect(() => trackWindowControls(), []);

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
      <DragGhost />
      <Toasts toasts={toasts} />
      {busy && <ProgressOverlay message={busy.message} progress={busy.progress} />}
    </>
  );
}

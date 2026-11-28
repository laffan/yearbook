import { useEffect, useRef, useState } from "react";
import { call, importPaths, onFileDrop } from "../lib/api";
import { spreadLabel } from "../lib/geometry";
import type { Op } from "../lib/types";
import { currentSpread, localWrites, useStore } from "../store";
import { ExportPanel } from "./ExportPanel";
import { PhotoPanel } from "./PhotoPanel";
import { SpreadCanvas } from "./SpreadCanvas";
import { SpreadNavigator } from "./SpreadNavigator";
import { TemplatePicker } from "./TemplatePicker";
import { Icon } from "./ui";

const SWATCHES = ["#ffffff", "#f5f1ea", "#e8e4dc", "#d9e2ec", "#1f2937", "#111111", "#7c2d12", "#14532d"];

export function Editor() {
  const store = useStore();
  const { project, info, canUndo, canRedo, undo, redo, apply, go, selectedFrameId, maskFrameId, select, enterMask, toast } = store;
  const spread = useStore(currentSpread);
  const [exportOpen, setExportOpen] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [bgOpen, setBgOpen] = useState(false);
  const [name, setName] = useState(project?.name ?? "");
  const revRef = useRef(project?.revision ?? 0);

  useEffect(() => setName(project?.name ?? ""), [project?.name]);
  useEffect(() => {
    revRef.current = project?.revision ?? 0;
  }, [project?.revision]);

  // Pick up changes written by other processes (e.g. an AI agent via MCP).
  useEffect(() => {
    if (!project) return;
    const id = project.id;
    const t = window.setInterval(async () => {
      if (localWrites.pending > 0 || Date.now() - localWrites.lastAt < 1000) return;
      try {
        const { revision } = await call<{ revision: number }>("project.revision", { projectId: id });
        if (localWrites.pending > 0) return;
        if (revision > revRef.current && useStore.getState().project?.id === id) {
          revRef.current = revision;
          await useStore.getState().reloadProject();
          toast("Updated from another app (e.g. an AI agent)");
        }
      } catch {
        /* project may have been deleted */
      }
    }, 1500);
    return () => window.clearInterval(t);
  }, [project?.id, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  // Files dropped from Finder go into the project's photo tray.
  useEffect(() => {
    let unlisten = () => {};
    void onFileDrop(async (paths) => {
      const { setBusy, refreshLibrary } = useStore.getState();
      setBusy({ message: "Importing dropped photos", progress: 0 });
      const report = await importPaths(paths, null, (d, t) => setBusy({ message: `Importing photos (${d}/${t})`, progress: t ? d / t : 0 })).finally(() =>
        setBusy(null),
      );
      await refreshLibrary();
      const ids = [...report.imported.map((p) => p.id), ...report.existing];
      if (ids.length) await useStore.getState().apply([{ op: "addPhotos", photoIds: ids }]);
    }).then((u) => (unlisten = u));
    return () => unlisten();
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      const s = useStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) void s.redo();
        else void s.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        void s.redo();
        return;
      }
      const fid = s.selectedFrameId;
      if (e.key === "Escape") {
        if (s.maskFrameId) s.enterMask(null);
        else s.select(null);
        return;
      }
      if (!fid) {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          const p = s.project;
          if (!p) return;
          const list = [...(p.cover ? [p.cover.id] : []), ...p.spreads.map((x) => x.id)];
          const i = list.indexOf(s.spreadId ?? "");
          const j = Math.min(list.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1)));
          s.setSpread(list[j]);
        }
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        void s.apply([{ op: "deleteFrame", frameId: fid }]);
        return;
      }
      if (e.key === "Enter") {
        if (s.maskFrameId) s.enterMask(null);
        else s.enterMask(fid);
        return;
      }
      const step = e.shiftKey ? 9 : 1;
      const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (moves[e.key] && !s.maskFrameId) {
        e.preventDefault();
        const f = s.project?.spreads.concat(s.project.cover ? [s.project.cover] : []).flatMap((x) => x.frames).find((x) => x.id === fid);
        if (f) void s.apply([{ op: "updateFrame", frameId: fid, x: f.x + moves[e.key][0], y: f.y + moves[e.key][1] }]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!project || !spread) return null;
  const n = project.spreads.length;
  const index = project.spreads.findIndex((s) => s.id === spread.id);
  const isCover = project.cover?.id === spread.id;
  const selected = spread.frames.find((f) => f.id === selectedFrameId) ?? null;
  const pagesLabel = isCover ? "Cover" : index === 0 || index === n - 1 ? `Page ${spreadLabel(n, index)}` : `Pages ${spreadLabel(n, index)}`;

  const frameOps = (op: Op) => void apply([op]);

  return (
    <div className="editor">
      <header className="topbar">
        <button className="btn ghost" onClick={() => go({ name: "home" })} title="Back to projects">
          <Icon name="back" /> Projects
        </button>
        <input
          className="title-input"
          value={name}
          aria-label="Book title"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== project.name && apply([{ op: "rename", name }])}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
        <div className="topbar-group">
          <button className="icon-btn" disabled={!canUndo} onClick={() => undo()} title="Undo (⌘Z)" aria-label="Undo">
            <Icon name="undo" />
          </button>
          <button className="icon-btn" disabled={!canRedo} onClick={() => redo()} title="Redo (⇧⌘Z)" aria-label="Redo">
            <Icon name="redo" />
          </button>
        </div>
        <div className="spacer" />
        {info && info.issues.length > 0 && (
          <span className="issue-pill" title={info.issues.join("\n")}>
            {info.issues.length} issue{info.issues.length > 1 ? "s" : ""}
          </span>
        )}
        <span className="muted small">{info?.pageCount ?? 0} pages</span>
        <button className={`btn primary ${exportOpen ? "pressed" : ""}`} onClick={() => setExportOpen(!exportOpen)}>
          <Icon name="download" /> Output
        </button>
      </header>

      <div className="editor-body">
        <PhotoPanel />
        <main className="workspace">
          <div className="canvas-toolbar">
            <strong className="pages-label">{pagesLabel}</strong>
            <button className="btn small" onClick={() => setLayoutOpen(true)}>
              <Icon name="layout" size={16} /> Layout
            </button>
            <div className="popover-wrap">
              <button className="btn small" onClick={() => setBgOpen(!bgOpen)}>
                <Icon name="palette" size={16} /> Background
              </button>
              {bgOpen && (
                <div className="popover swatches" onMouseLeave={() => setBgOpen(false)}>
                  {SWATCHES.map((c) => (
                    <button
                      key={c}
                      className={`swatch ${(spread.background ?? "#ffffff") === c ? "on" : ""}`}
                      style={{ background: c }}
                      aria-label={`Background ${c}`}
                      onClick={() => apply([{ op: "setBackground", spreadId: spread.id, color: c === "#ffffff" ? null : c }])}
                    />
                  ))}
                  <label className="swatch custom" title="Custom colour">
                    <input
                      type="color"
                      value={spread.background ?? "#ffffff"}
                      onChange={(e) => apply([{ op: "setBackground", spreadId: spread.id, color: e.target.value }])}
                    />
                  </label>
                </div>
              )}
            </div>
            <button
              className="btn small"
              title="Fill empty frames with unused photos"
              onClick={async () => {
                const r = await apply([{ op: "autoFill", spreadIds: [spread.id] }]);
                const filled = (r?.[0]?.filled as number) ?? 0;
                toast(filled ? `Placed ${filled} photo(s)` : "No empty frames or unused photos on this spread");
              }}
            >
              <Icon name="wand" size={16} /> Autofill
            </button>
            <label className="check small">
              <input type="checkbox" checked={store.showGuides} onChange={(e) => store.setShowGuides(e.target.checked)} /> Guides
            </label>
            <div className="spacer" />
            {selected && (
              <div className="frame-tools" role="toolbar" aria-label="Selected frame">
                {selected.photoId && (
                  <button className={`btn small ${maskFrameId ? "pressed" : ""}`} onClick={() => enterMask(maskFrameId ? null : selected.id)} title="Adjust crop (double-click)">
                    <Icon name="crop" size={16} /> Crop
                  </button>
                )}
                {selected.photoId && (
                  <button className="btn small" onClick={() => frameOps({ op: "clearFrame", frameId: selected.id })} title="Remove the photo, keep the frame">
                    Remove photo
                  </button>
                )}
                <button className="icon-btn" onClick={() => frameOps({ op: "arrangeFrame", frameId: selected.id, to: "front" })} title="Bring to front" aria-label="Bring to front">
                  <Icon name="front" />
                </button>
                <button className="icon-btn" onClick={() => frameOps({ op: "arrangeFrame", frameId: selected.id, to: "back" })} title="Send to back" aria-label="Send to back">
                  <Icon name="back2" />
                </button>
                <button
                  className="icon-btn danger"
                  onClick={() => {
                    frameOps({ op: "deleteFrame", frameId: selected.id });
                    select(null);
                  }}
                  title="Delete frame (⌫)"
                  aria-label="Delete frame"
                >
                  <Icon name="trash" />
                </button>
              </div>
            )}
          </div>
          <SpreadCanvas />
        </main>
        <SpreadNavigator />
      </div>

      {exportOpen && <ExportPanel onClose={() => setExportOpen(false)} />}
      {layoutOpen && (
        <TemplatePicker
          mode="apply"
          isCover={isCover}
          initialSide={index === 0 ? "right" : index === n - 1 ? "left" : "right"}
          onClose={() => setLayoutOpen(false)}
          onPick={async (c) => {
            setLayoutOpen(false);
            const side = c.side ?? "spread";
            const templateId = side === "spread" ? c.spread : side === "left" ? c.left : c.right;
            if (!templateId) return;
            const mapped = isCover ? (side === "left" ? "back" : side === "right" ? "front" : "spread") : side;
            await apply([{ op: "applyTemplate", spreadId: spread.id, side: mapped, templateId }]);
          }}
        />
      )}
    </div>
  );
}

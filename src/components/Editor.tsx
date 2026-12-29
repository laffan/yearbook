import { useEffect, useRef, useState } from "react";
import { deleteFrame, selectedFrame, stepSpread } from "../lib/actions";
import { call, importPaths, onFileDrop } from "../lib/api";
import { shortcutLabel } from "../lib/commands";
import { COLUMN_LIMITS, useEditorLayout } from "../lib/editorLayout";
import { addToProject, runImport } from "../lib/importPhotos";
import { anyLayerOpen } from "../lib/layers";
import { isIPad, windowBar } from "../lib/platform";
import { currentSpread, localWrites, useStore, usedCounts } from "../store";
import { AddPhotosDialog } from "./AddPhotosDialog";
import { EditorToolbar } from "./EditorToolbar";
import { ExportPanel } from "./ExportPanel";
import { PhotoPanel } from "./PhotoPanel";
import { SpreadCanvas } from "./SpreadCanvas";
import { SpreadNavigator } from "./SpreadNavigator";
import { SpreadsOverview } from "./SpreadsOverview";
import { TemplatePicker } from "./TemplatePicker";
import { CommandButton } from "./ToolRow";
import { Icon } from "./ui";

export function Editor() {
  const { project, info, apply, go, toast, dialog, openDialog, setSpread } = useStore();
  const spread = useStore(currentSpread);
  const [toolSlot, setToolSlot] = useState<HTMLElement | null>(null);
  const [name, setName] = useState(project?.name ?? "");
  const { columns, panels, setColumn, resetColumn, togglePanel } = useEditorLayout();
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

  // Files dropped from Finder go into the book's photo tray.
  useEffect(() => {
    let unlisten = () => {};
    void onFileDrop(async (paths) => {
      const result = await runImport((onProgress) => importPaths(paths, null, onProgress));
      if (result) await addToProject(result.ids);
    }).then((u) => (unlisten = u));
    return () => unlisten();
  }, []);

  // Keys that act on the page. Shortcuts with ⌘ are in lib/commands.ts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || anyLayerOpen()) return;
      const el = e.target as HTMLElement;
      if (el.closest?.("input, textarea, select, [contenteditable]")) return;
      // Return and Space press the button that has focus.
      if ((e.key === "Enter" || e.key === " ") && el.closest?.("button, a")) return;
      const s = useStore.getState();
      const f = selectedFrame(s);
      if (e.key === "Escape") {
        if (s.maskFrameId) s.enterMask(null);
        else s.select(null);
        return;
      }
      if (!f) {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          stepSpread(e.key === "ArrowRight" ? 1 : -1);
        }
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteFrame(f.id);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (f.text) s.setEditingText(f.id);
        else if (s.maskFrameId) s.enterMask(null);
        else if (f.photoId) s.enterMask(f.id);
        return;
      }
      const step = e.shiftKey ? 9 : 1;
      const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const move = moves[e.key];
      if (move && !s.maskFrameId) {
        e.preventDefault();
        void s.apply([{ op: "updateFrame", frameId: f.id, x: f.x + move[0], y: f.y + move[1] }]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!project || !spread) return null;
  const n = project.spreads.length;
  const index = project.spreads.findIndex((s) => s.id === spread.id);
  const isCover = project.cover?.id === spread.id;
  const close = () => openDialog(null);

  function startResize(e: React.PointerEvent, side: "left" | "right") {
    e.preventDefault();
    const { pointerId, clientX: startX } = e;
    const start = columns[side];
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const d = ev.clientX - startX;
      setColumn(side, side === "left" ? start + d : start - d);
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      document.body.classList.remove("col-resizing");
    };
    document.body.classList.add("col-resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  const splitter = (side: "left" | "right", label: string) =>
    panels[side] && (
      <div
        className={`col-splitter ${side}`}
        style={{ [side]: columns[side] }}
        onPointerDown={(e) => startResize(e, side)}
        onDoubleClick={() => resetColumn(side)}
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuenow={columns[side]}
        aria-valuemin={COLUMN_LIMITS[side][0]}
        aria-valuemax={COLUMN_LIMITS[side][1]}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          setColumn(side, columns[side] + ((e.key === "ArrowRight") === (side === "left") ? 16 : -16));
        }}
        title="Drag to resize (double-click to reset)"
      />
    );

  const panelToggle = (side: "left" | "right", label: string) => (
    <button
      className={panels[side] ? "icon-btn on" : "btn small"}
      aria-pressed={panels[side]}
      aria-label={`${panels[side] ? "Hide" : "Show"} ${label.toLowerCase()}`}
      title={`${panels[side] ? "Hide" : "Show"} ${label.toLowerCase()}`}
      onClick={() => togglePanel(side)}
    >
      {side === "left" && <Icon name="panelLeft" />}
      {!panels[side] && <span className="label">{label}</span>}
      {side === "right" && <Icon name="panelRight" />}
    </button>
  );

  return (
    <div className="editor">
      <header className="topbar" {...windowBar}>
        <button className="btn" onClick={() => go({ name: "home" })} title="All books" aria-label="All books">
          <Icon name="back" /> <span className="label">Books</span>
        </button>
        {panelToggle("left", "Photos")}
        <input
          className="title-input"
          value={name}
          aria-label="Book title"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== project.name && apply([{ op: "rename", name }])}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
        <div className="topbar-group">
          <CommandButton id="undo" icon={<Icon name="undo" />} />
          <CommandButton id="redo" icon={<Icon name="redo" />} />
        </div>
        <div className="spacer" />
        {info && info.issues.length > 0 && (
          <button className="issue-pill" title={info.issues.join("\n")} onClick={() => openDialog("export")}>
            {info.issues.length} issue{info.issues.length > 1 ? "s" : ""}
          </button>
        )}
        <span className="muted small page-count">{info?.pageCount ?? 0} pages</span>
        <button
          className={`btn primary export-btn ${dialog === "export" ? "pressed" : ""}`}
          aria-label="Export"
          title={`Export PDFs (${shortcutLabel("export")})`}
          aria-expanded={dialog === "export"}
          onClick={() => openDialog(dialog === "export" ? null : "export")}
        >
          <Icon name="download" /> <span className="label">Export</span>
        </button>
        {panelToggle("right", "Spreads")}
      </header>

      <div
        className="editor-body"
        style={{
          gridTemplateColumns: [panels.left && `${columns.left}px`, "minmax(0, 1fr)", panels.right && `${columns.right}px`].filter(Boolean).join(" "),
        }}
      >
        {splitter("left", "Resize photo column")}
        {splitter("right", "Resize spread navigator")}
        <PhotoPanel hidden={!panels.left} />
        <main className="workspace">
          <EditorToolbar slot={setToolSlot} />
          <SpreadCanvas toolSlot={toolSlot} />
          <FirstHint />
        </main>
        <SpreadNavigator hidden={!panels.right} />
      </div>
      {dialog === "arrange" && <SpreadsOverview onClose={close} />}
      {dialog === "addPhotos" && <AddPhotosDialog onClose={close} />}
      {dialog === "export" && <ExportPanel onClose={close} />}
      {dialog === "addSpread" && (
        <TemplatePicker
          mode="new"
          onClose={close}
          onPick={async (choice) => {
            close();
            const r = await apply([
              {
                op: "addSpread",
                after: index >= 0 && index < n - 1 ? spread.id : undefined,
                spreadTemplate: choice.spread ?? undefined,
                leftTemplate: choice.left ?? undefined,
                rightTemplate: choice.right ?? undefined,
              },
            ]);
            const id = r?.[0]?.spreadId as string | undefined;
            if (id) setSpread(id);
          }}
        />
      )}
      {dialog === "layout" && (
        <TemplatePicker
          mode="apply"
          isCover={isCover}
          initialSide={index === 0 ? "right" : index === n - 1 ? "left" : "right"}
          onClose={close}
          onPick={async (c) => {
            close();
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

const HINT_KEY = "yearbook.hintSeen";

/** How to begin, over the page of a book with nothing on it yet. Shown until
 * it is closed or a photo is placed, and then never again. */
function FirstHint() {
  const hasPhotos = useStore((s) => usedCounts(s.project).size > 0);
  const [seen, setSeen] = useState(() => {
    try {
      return !!localStorage.getItem(HINT_KEY);
    } catch {
      return true;
    }
  });
  // A book that already has photos says nothing about whether this was read.
  const [shown] = useState(!seen && !hasPhotos);
  const done = () => {
    setSeen(true);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    if (shown && hasPhotos) done();
  }, [shown, hasPhotos]);
  if (!shown || seen) return null;
  return (
    <div className="first-hint" role="note">
      <span>
        Drag photos from the tray onto the page. {isIPad ? "Double-tap" : "Double-click"} a photo to crop it, or a text box to edit it.
      </span>
      <button className="icon-btn tiny" onClick={done} aria-label="Close" title="Close">
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placePhotos } from "../lib/actions";
import { previewUrl } from "../lib/api";
import { useCanvasZoom } from "../lib/canvasZoom";
import { shortcutLabel } from "../lib/commands";
import { registerDropTarget, useDnd } from "../lib/dnd";
import {
  clampCrop,
  cropKeepingImage,
  effectiveDpi,
  frameContains,
  imageScale,
  rotatePoint,
} from "../lib/geometry";
import { cssFont, layout } from "../lib/fonts";
import { isIPad } from "../lib/platform";
import { textHeight } from "../lib/text";
import type { Crop, Frame, Op, Photo } from "../lib/types";
import { currentSpread, useStore } from "../store";
import { FrameImage, spreadGeometry, SpreadView, TextBox, type SpreadGeometry } from "./SpreadView";
import { CommandButton, ToolRow, type Tool } from "./ToolRow";
import { Icon, MenuItem, MenuSeparator } from "./ui";

type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const MIN_SIZE = 18;
const SAFE_OUT = 18; // 0.25 in
const SAFE_GUTTER = 45; // 0.625 in

type Gesture =
  | { kind: "move"; id: string; start: [number, number]; orig: Frame; moved: boolean }
  | { kind: "resize"; id: string; handle: Handle; start: [number, number]; orig: Frame; mask: boolean }
  | { kind: "rotate"; id: string; start: [number, number]; orig: Frame }
  | { kind: "pan"; id: string; start: [number, number]; orig: Frame };

interface Guide {
  axis: "x" | "y";
  at: number;
}

/** `toolSlot`: where the crop controls go, in the row above the page. */
export function SpreadCanvas({ toolSlot }: { toolSlot: HTMLElement | null }) {
  const { project, info, photos, selectedFrameId, maskFrameId, apply, select, enterMask, showGuides, toast, editingTextId, setEditingText, zoom, setZoom } =
    useStore();
  const spread = useStore(currentSpread);
  const wrapRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 800, h: 500 });
  const [drafts, setDraftsState] = useState<Record<string, Frame>>({});
  const draftsRef = useRef<Record<string, Frame>>({});
  const setDrafts = useCallback((fn: (d: Record<string, Frame>) => Record<string, Frame>) => {
    draftsRef.current = fn(draftsRef.current);
    setDraftsState(draftsRef.current);
  }, []);
  const [guides, setGuides] = useState<Guide[]>([]);
  // Guides linger briefly (fading out) after a drag ends.
  const [fading, setFading] = useState<Guide[]>([]);
  const fadeTimer = useRef<number | undefined>(undefined);
  const gesture = useRef<Gesture | null>(null);
  /** What was selected before the finger now down selected something else. */
  const selectedBefore = useRef<string | null>(null);
  // Manual double-click/tap detection (pointer capture swallows dblclick).
  const lastTap = useRef<{ id: string; t: number; x: number; y: number } | null>(null);
  const drag = useDnd((s) => s.drag);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Drafts are cleared once the server state for that frame arrives.
  useEffect(() => setDrafts(() => ({})), [project, setDrafts]);

  const isCover = !!project?.cover && spread?.id === project.cover.id;
  const index = project && spread ? project.spreads.findIndex((s) => s.id === spread.id) : 0;
  const geom: SpreadGeometry | null = useMemo(
    () => (project && spread ? spreadGeometry(project.format, project.spreads.length, index, info?.cover ?? null, isCover) : null),
    [project, spread, index, info?.cover, isCover],
  );

  const fitScale = geom ? Math.min((box.w - 48) / (geom.w + 2 * geom.bleed), (box.h - 56) / (geom.h + 2 * geom.bleed)) : 1;
  const scale = Math.max(0.05, fitScale * zoom);

  const frames = useMemo(() => (spread ? spread.frames.map((f) => drafts[f.id] ?? f) : []), [spread, drafts]);

  /** Client coordinates → spread points. */
  const toPt = useCallback(
    (clientX: number, clientY: number): [number, number] => {
      const el = stageRef.current;
      if (!el || !geom) return [0, 0];
      const r = el.getBoundingClientRect();
      return [(clientX - r.left) / scale - geom.bleed, (clientY - r.top) / scale - geom.bleed];
    },
    [geom, scale],
  );

  /** Topmost photo frame under a point (text boxes don't take photos). */
  const frameAt = useCallback(
    (x: number, y: number) => {
      for (let i = frames.length - 1; i >= 0; i--) if (!frames[i].text && frameContains(frames[i], x, y)) return frames[i];
      return null;
    },
    [frames],
  );

  // ---- dropping photos from the photo panel --------------------------------
  const hoverFrameId = useMemo(() => {
    if (!drag || !stageRef.current) return null;
    const [x, y] = toPt(drag.x, drag.y);
    return frameAt(x, y)?.id ?? null;
  }, [drag, toPt, frameAt]);

  useEffect(() => {
    return registerDropTarget("canvas", (photoIds, cx, cy) => {
      if (!project || !spread || !geom) return;
      const [x, y] = toPt(cx, cy);
      const hit = frameAt(x, y);
      if (photoIds.length > 1) {
        const { setTraySelection } = useStore.getState();
        void placePhotos(photoIds, { frameId: hit?.id ?? null, x }).then((left) => setTraySelection(left.length ? new Set(left) : null));
        return;
      }
      const [photoId] = photoIds;
      if (hit) {
        void apply([{ op: "placePhoto", frameId: hit.id, photoId }]).then(() => select(hit.id));
        return;
      }
      const area = geom.printed.find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
      if (!area) {
        if (geom.inactive.length) toast("That side of the spread is the inside of the cover and isn't printed.");
        return;
      }
      const photo = photos.get(photoId);
      const aspect = photo ? photo.width / photo.height : 1.5;
      const pageW = isCover && geom.cover ? geom.cover.front.w : project.format.width;
      let w = pageW * 0.5;
      let h = w / aspect;
      if (h > geom.h * 0.6) {
        h = geom.h * 0.6;
        w = h * aspect;
      }
      const fx = Math.min(Math.max(x - w / 2, area.x), area.x + area.w - w);
      const fy = Math.min(Math.max(y - h / 2, area.y), area.y + area.h - h);
      void apply([{ op: "addFrame", spreadId: spread.id, x: fx, y: fy, w, h, photoId }]).then((r) => {
        const id = r?.[0]?.frameId as string | undefined;
        if (id) select(id);
      });
    });
  }, [project, spread, geom, toPt, frameAt, apply, select, photos, isCover, toast]);

  // ---- snapping ------------------------------------------------------------
  const snapLines = useMemo(() => {
    if (!project || !geom) return { xs: [] as number[], ys: [] as number[] };
    const m = project.layout.margin;
    const xs: number[] = [];
    const ys = [0, geom.h / 2, geom.h, m, geom.h - m, -geom.bleed, geom.h + geom.bleed];
    if (geom.cover) {
      const c = geom.cover;
      for (const r of [c.back, c.spine, c.front]) xs.push(r.x, r.x + r.w / 2, r.x + r.w);
      xs.push(0, c.width, -c.bleed, c.width + c.bleed);
    } else {
      const W = project.format.width;
      xs.push(0, W / 2, W, 1.5 * W, 2 * W, m, W - m, W + m, 2 * W - m, -geom.bleed, 2 * W + geom.bleed);
    }
    return { xs, ys };
  }, [project, geom]);

  /** Axis-aligned bounds of a (possibly rotated) frame. */
  function bounds(f: Frame) {
    if (!f.rotation) return { x: f.x, y: f.y, w: f.w, h: f.h };
    const cx = f.x + f.w / 2;
    const cy = f.y + f.h / 2;
    const pts = [
      [-f.w / 2, -f.h / 2],
      [f.w / 2, -f.h / 2],
      [f.w / 2, f.h / 2],
      [-f.w / 2, f.h / 2],
    ].map(([px, py]) => rotatePoint(px, py, f.rotation));
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs);
    const y0 = Math.min(...ys);
    return { x: cx + x0, y: cy + y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
  }

  /** Gentle snapping of an item's edges and centre to page lines and other items. */
  function snapMove(f: Frame, exclude: string): { x: number; y: number; guides: Guide[] } {
    const tol = 6 / scale;
    const others = frames.filter((o) => o.id !== exclude).map(bounds);
    const xs = [...snapLines.xs, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
    const ys = [...snapLines.ys, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
    const out: Guide[] = [];
    const bb = bounds(f);
    const pick = (start: number, size: number, lines: number[]) => {
      let best: [number, number] | null = null;
      for (const off of [0, size / 2, size]) for (const g of lines) {
        const d = g - (start + off);
        if (Math.abs(d) < tol && (!best || Math.abs(d) < Math.abs(best[0]))) best = [d, g];
      }
      return best;
    };
    let { x, y } = f;
    const bx = pick(bb.x, bb.w, xs);
    if (bx) {
      x += bx[0];
      out.push({ axis: "x", at: bx[1] });
    }
    const by = pick(bb.y, bb.h, ys);
    if (by) {
      y += by[0];
      out.push({ axis: "y", at: by[1] });
    }
    return { x, y, guides: out };
  }

  function snapValue(v: number, lines: number[]): [number, number | null] {
    const tol = 6 / scale;
    let best: number | null = null;
    for (const g of lines) if (Math.abs(g - v) < tol && (best === null || Math.abs(g - v) < Math.abs(best - v))) best = g;
    return best === null ? [v, null] : [best, best];
  }

  // ---- gestures ------------------------------------------------------------
  function startGesture(e: React.PointerEvent, g: Gesture) {
    if (!e.isPrimary) return; // a second finger pinches (lib/canvasZoom.ts)
    e.stopPropagation();
    e.preventDefault();
    gesture.current = g;
    stageRef.current?.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: React.PointerEvent) {
    const g = gesture.current;
    if (!g) return;
    const [px, py] = toPt(e.clientX, e.clientY);
    const dx = px - g.start[0];
    const dy = py - g.start[1];
    const o = g.orig;
    if (g.kind === "move") {
      if (!g.moved && Math.hypot(dx * scale, dy * scale) < 3) return;
      g.moved = true;
      const cand = { ...o, x: o.x + dx, y: o.y + dy };
      const s = e.altKey ? { x: cand.x, y: cand.y, guides: [] } : snapMove(cand, o.id);
      setGuides(s.guides);
      setDrafts((d) => ({ ...d, [o.id]: { ...cand, x: s.x, y: s.y } }));
    } else if (g.kind === "resize") {
      const [ldx, ldy] = rotatePoint(dx, dy, -o.rotation);
      let l = 0, t = 0, r = o.w, b = o.h;
      if (g.handle.includes("w")) l += ldx;
      if (g.handle.includes("e")) r += ldx;
      if (g.handle.includes("n")) t += ldy;
      if (g.handle.includes("s")) b += ldy;
      const newGuides: Guide[] = [];
      if (!o.rotation && !e.altKey) {
        const xs = [...snapLines.xs, ...frames.filter((f) => f.id !== o.id).flatMap((f) => [f.x, f.x + f.w])];
        const ys = [...snapLines.ys, ...frames.filter((f) => f.id !== o.id).flatMap((f) => [f.y, f.y + f.h])];
        if (g.handle.includes("w")) { const [v, gl] = snapValue(o.x + l, xs); l = v - o.x; if (gl !== null) newGuides.push({ axis: "x", at: gl }); }
        if (g.handle.includes("e")) { const [v, gl] = snapValue(o.x + r, xs); r = v - o.x; if (gl !== null) newGuides.push({ axis: "x", at: gl }); }
        if (g.handle.includes("n")) { const [v, gl] = snapValue(o.y + t, ys); t = v - o.y; if (gl !== null) newGuides.push({ axis: "y", at: gl }); }
        if (g.handle.includes("s")) { const [v, gl] = snapValue(o.y + b, ys); b = v - o.y; if (gl !== null) newGuides.push({ axis: "y", at: gl }); }
      }
      // Corner handles scale text (box and font size together).
      const scaleText = !!o.text && g.handle.length === 2;
      if ((e.shiftKey || scaleText) && g.handle.length === 2) {
        const aspect = o.w / o.h;
        const w0 = r - l;
        const h0 = w0 / aspect;
        if (g.handle.includes("n")) t = b - h0;
        else b = t + h0;
      }
      if (r - l < MIN_SIZE) { if (g.handle.includes("w")) l = r - MIN_SIZE; else r = l + MIN_SIZE; }
      if (b - t < MIN_SIZE) { if (g.handle.includes("n")) t = b - MIN_SIZE; else b = t + MIN_SIZE; }
      const nw = r - l;
      const nh = b - t;
      // shift of the local centre, rotated back into spread space
      const [cdx, cdy] = rotatePoint((l + r) / 2 - o.w / 2, (t + b) / 2 - o.h / 2, o.rotation);
      const cx = o.x + o.w / 2 + cdx;
      const cy = o.y + o.h / 2 + cdy;
      const next: Frame = { ...o, x: cx - nw / 2, y: cy - nh / 2, w: nw, h: nh };
      if (scaleText && o.text) {
        next.text = { ...o.text, size: Math.max(2, Math.round(o.text.size * (nw / o.w) * 10) / 10) };
      }
      if (g.mask && o.photoId) {
        const p = photos.get(o.photoId);
        if (p) next.crop = cropKeepingImage(o, next, p.width, p.height);
      }
      setGuides(newGuides);
      setDrafts((d) => ({ ...d, [o.id]: next }));
    } else if (g.kind === "rotate") {
      const cx = o.x + o.w / 2;
      const cy = o.y + o.h / 2;
      const a0 = Math.atan2(g.start[1] - cy, g.start[0] - cx);
      const a1 = Math.atan2(py - cy, px - cx);
      let rot = o.rotation + ((a1 - a0) * 180) / Math.PI;
      if (e.shiftKey) rot = Math.round(rot / 15) * 15;
      else for (const s of [-180, -90, 0, 90, 180]) if (Math.abs(rot - s) < 3) rot = s;
      rot = ((((rot + 180) % 360) + 360) % 360) - 180;
      setDrafts((d) => ({ ...d, [o.id]: { ...o, rotation: rot } }));
    } else if (g.kind === "pan") {
      const p = o.photoId ? photos.get(o.photoId) : undefined;
      if (!p) return;
      const [ldx, ldy] = rotatePoint(dx, dy, -o.rotation);
      const crop = clampCrop(o, { ...o.crop, x: o.crop.x + ldx / o.w, y: o.crop.y + ldy / o.h }, p.width, p.height);
      setDrafts((d) => ({ ...d, [o.id]: { ...o, crop } }));
    }
  }

  function onPointerUp() {
    const g = gesture.current;
    gesture.current = null;
    if (guides.length) {
      setFading(guides);
      window.clearTimeout(fadeTimer.current);
      fadeTimer.current = window.setTimeout(() => setFading([]), 600);
    }
    setGuides([]);
    if (!g) return;
    const d = draftsRef.current[g.id];
    if (!d) return;
    if (g.kind === "move" && !g.moved) return;
    const ops: Op[] = [
      {
        op: "updateFrame",
        frameId: g.id,
        x: d.x,
        y: d.y,
        w: d.w,
        h: d.h,
        rotation: d.rotation,
        crop: d.crop,
      },
    ];
    if (d.text && g.orig.text && d.text.size !== g.orig.text.size) {
      ops.push({ op: "updateText", frameId: g.id, size: d.text.size });
    }
    void apply(ops).then((r) => {
      if (!r) setDrafts((x) => {
        const c = { ...x };
        delete c[g.id];
        return c;
      });
    });
  }

  // The wheel zooms the photo being cropped (with Ctrl it is a pinch).
  function onWheel(e: React.WheelEvent) {
    if (e.ctrlKey || !mask || !maskPhoto) return;
    cropTo(mask, maskPhoto, mask.crop.zoom * Math.exp(-e.deltaY * 0.002));
  }

  function cropTo(f: Frame, photo: Photo, cropZoom: number) {
    const crop = clampCrop(f, { ...f.crop, zoom: Math.min(8, Math.max(1, cropZoom)) }, photo.width, photo.height);
    setDrafts((d) => ({ ...d, [f.id]: { ...f, crop } }));
    scheduleCommit(f.id, crop);
  }

  const mask = maskFrameId ? frames.find((f) => f.id === maskFrameId) ?? null : null;
  const maskPhoto = mask?.photoId ? photos.get(mask.photoId) : undefined;
  const cropped = useRef<{ frame: Frame; photo: Photo } | null>(null);

  useCanvasZoom({
    scroller: scrollRef,
    stage: stageRef,
    scale,
    onPinchStart() {
      // Put back what the first finger had begun to move or select.
      const g = gesture.current;
      gesture.current = null;
      lastTap.current = null;
      setGuides([]);
      if (g) {
        setDrafts((d) => {
          const rest = { ...d };
          delete rest[g.id];
          return rest;
        });
        if (g.kind === "move") select(selectedBefore.current);
      }
      cropped.current = mask && maskPhoto ? { frame: mask, photo: maskPhoto } : null;
      return !!cropped.current;
    },
    onCropPinch(factor) {
      const c = cropped.current;
      if (c) cropTo(c.frame, c.photo, c.frame.crop.zoom * factor);
    },
  });

  const commitTimer = useRef<number | undefined>(undefined);
  function scheduleCommit(frameId: string, crop: Crop) {
    window.clearTimeout(commitTimer.current);
    commitTimer.current = window.setTimeout(() => void apply([{ op: "updateFrame", frameId, crop }]), 250);
  }

  if (!project || !spread || !geom) return <div className="canvas-wrap" ref={wrapRef} />;

  const pad = geom.bleed;
  const W = (geom.w + 2 * pad) * scale;
  const H = (geom.h + 2 * pad) * scale;

  /** The frame as a control: Tab reaches it, Return or Space selects it. */
  const asControl = (f: Frame, label: string) => ({
    role: "button",
    tabIndex: 0,
    "aria-label": label,
    "aria-pressed": f.id === selectedFrameId,
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key !== "Enter" && e.key !== " ") || e.target !== e.currentTarget) return;
      if (f.id === selectedFrameId && e.key === "Enter") return; // crops or edits (Editor.tsx)
      e.preventDefault();
      e.stopPropagation();
      select(f.id);
    },
    // A screen reader's click comes without the pointer events.
    onClick: (e: React.MouseEvent) => e.detail === 0 && select(f.id),
  });

  /** Keys act on what was pressed last, not on a button used before it. (A
   * drag cancels the press, and with it the browser's own change of focus.) */
  const takeFocus = (e: React.PointerEvent<HTMLElement>) => e.currentTarget.focus({ preventScroll: true });

  const renderFrame = (f: Frame) => {
    if (f.text) return renderText(f);
    const selected = f.id === selectedFrameId;
    const inMask = f.id === maskFrameId;
    const photo = f.photoId ? photos.get(f.photoId) : undefined;
    const dpi = photo ? effectiveDpi(f, photo.width, photo.height) : 999;
    return (
      <div
        key={f.id}
        className={`frame interactive ${f.photoId ? "" : "empty"} ${selected ? "selected" : ""} ${hoverFrameId === f.id ? "drop-hover" : ""} ${inMask ? "masking" : ""}`}
        style={{
          left: f.x * scale,
          top: f.y * scale,
          width: f.w * scale,
          height: f.h * scale,
          transform: f.rotation ? `rotate(${f.rotation}deg)` : undefined,
        }}
        {...asControl(f, photo ? `Photo ${photo.filename}` : "Empty frame")}
        onPointerDown={(e) => {
          if (!e.isPrimary) return;
          takeFocus(e);
          if (maskFrameId && maskFrameId !== f.id) {
            enterMask(null);
          }
          if (inMask) {
            startGesture(e, { kind: "pan", id: f.id, start: toPt(e.clientX, e.clientY), orig: f });
            return;
          }
          const now = performance.now();
          const lt = lastTap.current;
          if (lt && lt.id === f.id && now - lt.t < 400 && Math.hypot(lt.x - e.clientX, lt.y - e.clientY) < 10) {
            lastTap.current = null;
            if (f.photoId) {
              e.stopPropagation();
              enterMask(f.id);
              return;
            }
          }
          lastTap.current = { id: f.id, t: now, x: e.clientX, y: e.clientY };
          selectedBefore.current = selectedFrameId;
          select(f.id);
          startGesture(e, { kind: "move", id: f.id, start: toPt(e.clientX, e.clientY), orig: f, moved: false });
        }}
        data-frame-id={f.id}
      >
        <div className="frame-clip">
          <FrameImage frame={f} photo={photo} scale={scale} quality="preview" />
          {!f.photoId && (
            <div className="frame-placeholder">
              <Icon name="image" size={Math.max(14, Math.min(36, f.w * scale * 0.18))} />
              {f.w * scale > 110 && <span>Drag a photo here</span>}
            </div>
          )}
        </div>
        {photo && dpi < 150 && !inMask && (
          <span className="lowres" title={`This photo prints at about ${Math.round(dpi)} dpi; 300 is ideal`}>
            ! {Math.round(dpi)} dpi
          </span>
        )}
        {(selected || inMask) && handles(f, inMask)}
      </div>
    );
  };

  /** Resize and rotate handles, fewer where they would cover the frame. */
  const handles = (f: Frame, inMask = false) => {
    const w = f.w * scale;
    const h = f.h * scale;
    // The mid-edge handles need room between the corners.
    const room = isIPad ? 100 : 44;
    // Text: the sides set the width, one corner scales the text. The height
    // follows the lines, so the top and bottom have nothing to do.
    const shown: Handle[] = f.text
      ? ["w", "e", "se"]
      : HANDLES.filter((x) => x.length === 2 || (x === "n" || x === "s" ? w : h) >= room);
    // Rotate from below when there is no space above the frame.
    const above = Math.max(20, (box.h - 38 - H) / 2) + (f.y + pad) * scale;
    const below = Math.abs(f.rotation) <= 45 && above < (isIPad ? 64 : 36);
    return (
      <div className={`handles ${Math.min(w, h) < 60 ? "compact" : ""}`} aria-hidden="true">
        {shown.map((x) => (
          <span
            key={x}
            className={`handle h-${x} ${f.text && x === "se" ? "scale" : ""}`}
            title={f.text && x === "se" ? "Drag to scale the text" : undefined}
            onPointerDown={(e) => startGesture(e, { kind: "resize", id: f.id, handle: x, start: toPt(e.clientX, e.clientY), orig: f, mask: inMask })}
          />
        ))}
        {!inMask && (
          <span
            className={`rotate-handle ${below ? "below" : ""}`}
            title="Rotate (Shift: 15° steps)"
            onPointerDown={(e) => startGesture(e, { kind: "rotate", id: f.id, start: toPt(e.clientX, e.clientY), orig: f })}
          >
            <Icon name="rotate" size={12} />
          </span>
        )}
      </div>
    );
  };

  function renderText(f: Frame) {
    const t = f.text!;
    const selected = f.id === selectedFrameId;
    const editing = f.id === editingTextId;
    return (
      <div
        key={f.id}
        className={`frame interactive text ${selected ? "selected" : ""} ${editing ? "editing" : ""}`}
        style={{
          left: f.x * scale,
          top: f.y * scale,
          width: f.w * scale,
          height: f.h * scale,
          transform: f.rotation ? `rotate(${f.rotation}deg)` : undefined,
        }}
        {...(editing ? {} : asControl(f, `Text: ${t.text}`))}
        onPointerDown={(e) => {
          if (editing) {
            e.stopPropagation();
            return;
          }
          if (!e.isPrimary) return;
          takeFocus(e);
          if (maskFrameId) enterMask(null);
          const now = performance.now();
          const lt = lastTap.current;
          if (lt && lt.id === f.id && now - lt.t < 400 && Math.hypot(lt.x - e.clientX, lt.y - e.clientY) < 10) {
            lastTap.current = null;
            e.stopPropagation();
            e.preventDefault(); // the press would take focus from the text field
            select(f.id);
            setEditingText(f.id);
            return;
          }
          lastTap.current = { id: f.id, t: now, x: e.clientX, y: e.clientY };
          selectedBefore.current = selectedFrameId;
          select(f.id);
          startGesture(e, { kind: "move", id: f.id, start: toPt(e.clientX, e.clientY), orig: f, moved: false });
        }}
        data-frame-id={f.id}
      >
        {editing ? (
          <TextEditor
            frame={f}
            scale={scale}
            onDone={(value) => {
              setEditingText(null);
              if (value.trim() === "") {
                void apply([{ op: "deleteFrame", frameId: f.id }]);
                return;
              }
              if (value === t.text) return;
              const ops: Op[] = [{ op: "updateText", frameId: f.id, text: value }];
              // Grow the box so every line is inside it.
              const need = textHeight(layout({ ...t, text: value }, f.w), t);
              if (need > f.h) ops.push({ op: "updateFrame", frameId: f.id, h: need });
              void apply(ops);
            }}
          />
        ) : (
          <TextBox text={t} w={f.w} h={f.h} scale={scale} />
        )}
        {selected && !editing && handles(f)}
      </div>
    );
  }

  return (
    <div className="canvas-wrap" ref={wrapRef} onWheel={onWheel}>
      <div className="canvas-scroll" ref={scrollRef}>
        <div className="canvas-inner">
        <div
          className={`stage ${maskFrameId ? "mask-mode" : ""}`}
          ref={stageRef}
          style={{ width: W, height: H }}
          data-drop-target="canvas"
          onPointerDown={(e) => {
            if (!e.isPrimary) return;
            if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains("paper")) {
              if (maskFrameId) enterMask(null);
              else select(null);
            }
          }}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <SpreadView spread={spread} geom={geom} scale={scale} photos={photos} quality="preview" frames={frames} renderFrame={renderFrame} />
          {/* Mask mode: the full photo, semi-transparent outside the frame */}
          {mask && maskPhoto && (
            <MaskGhost frame={mask} photo={maskPhoto} scale={scale} pad={pad} onPointerDown={(e) => startGesture(e, { kind: "pan", id: mask.id, start: toPt(e.clientX, e.clientY), orig: mask })} />
          )}
          {showGuides && <Guides geom={geom} scale={scale} formatWidth={project.format.width} />}
          {(guides.length ? guides : fading).map((g, i) => (
            <div
              key={`${g.axis}${g.at}${i}`}
              className={`snap-guide ${g.axis} ${guides.length ? "" : "fading"}`}
              style={g.axis === "x" ? { left: (g.at + pad) * scale } : { top: (g.at + pad) * scale }}
            />
          ))}
        </div>
        <PageLabels geom={geom} scale={scale} pad={pad} project={project} index={index} isCover={isCover} width={W} />
        </div>
      </div>
      {mask &&
        maskPhoto &&
        toolSlot &&
        createPortal(
          <CropTools
            frame={mask}
            photo={maskPhoto}
            onChange={(crop) => {
              setDrafts((d) => ({ ...d, [mask.id]: { ...mask, crop } }));
              scheduleCommit(mask.id, crop);
            }}
            onDone={() => enterMask(null)}
          />,
          toolSlot,
        )}
      <div className="zoom-control" role="group" aria-label="Zoom">
        <CommandButton id="zoomOut" icon={<Icon name="zoomOut" />} />
        <button className="btn small ghost" onClick={() => setZoom(1)} title={`Zoom to Fit (${shortcutLabel("zoomFit")})`} aria-label={`Zoom to fit; now ${Math.round(zoom * 100)}%`}>
          {Math.round(zoom * 100)}%
        </button>
        <CommandButton id="zoomIn" icon={<Icon name="zoomIn" />} />
      </div>
    </div>
  );
}

function MaskGhost({
  frame,
  photo,
  scale,
  pad,
  onPointerDown,
}: {
  frame: Frame;
  photo: Photo;
  scale: number;
  pad: number;
  onPointerDown: (e: React.PointerEvent) => void;
}) {
  const k = imageScale(frame, photo.width, photo.height);
  const iw = photo.width * k * scale;
  const ih = photo.height * k * scale;
  const [dx, dy] = rotatePoint(frame.crop.x * frame.w, frame.crop.y * frame.h, frame.rotation);
  const cx = (frame.x + frame.w / 2 + dx + pad) * scale;
  const cy = (frame.y + frame.h / 2 + dy + pad) * scale;
  return (
    <img
      className="mask-ghost"
      src={previewUrl(photo.id)}
      alt=""
      draggable={false}
      onPointerDown={onPointerDown}
      style={{
        width: iw,
        height: ih,
        left: cx - iw / 2,
        top: cy - ih / 2,
        transform: `rotate(${frame.rotation + frame.crop.rotation}deg)`,
      }}
    />
  );
}

function CropTools({
  frame,
  photo,
  onChange,
  onDone,
}: {
  frame: Frame;
  photo: Photo;
  onChange: (c: Crop) => void;
  onDone: () => void;
}) {
  const c = frame.crop;
  const set = (patch: Partial<Crop>) => onChange(clampCrop(frame, { ...c, ...patch }, photo.width, photo.height));
  const reset = () => onChange({ zoom: 1, x: 0, y: 0, rotation: 0 });
  /** Quarter turns apart from the fine angle. */
  const quarters = Math.round(c.rotation / 90) * 90;

  const zoom = (
    <label className="slider">
      Zoom
      <input type="range" min={1} max={5} step={0.01} value={Math.max(1, c.zoom)} onChange={(e) => set({ zoom: Number(e.target.value) })} />
    </label>
  );
  const straighten = (
    <label className="slider">
      Rotate
      <input
        type="range"
        min={-45}
        max={45}
        step={0.5}
        value={c.rotation - quarters}
        aria-valuetext={`${c.rotation.toFixed(1)} degrees`}
        onChange={(e) => set({ rotation: quarters + Number(e.target.value) })}
      />
      <span className="mono">{c.rotation.toFixed(1)}°</span>
    </label>
  );
  const turn = (id: string, by: number, icon: string, label: string): Tool => ({
    id,
    node: (
      <button className="icon-btn" onClick={() => set({ rotation: c.rotation + by })} title={label} aria-label={label}>
        <Icon name={icon} />
      </button>
    ),
    menu: <MenuItem onClick={() => set({ rotation: c.rotation + by })}>{label}</MenuItem>,
  });
  const tools: Tool[] = [
    { id: "zoom", node: zoom, menu: <div className="menu-custom">{zoom}</div> },
    { id: "straighten", node: straighten, menu: <div className="menu-custom">{straighten}</div> },
    turn("left", -90, "rotateLeft", "Rotate Left"),
    turn("right", 90, "rotate", "Rotate Right"),
    {
      id: "reset",
      node: (
        <button className="btn small" onClick={reset}>
          Reset
        </button>
      ),
      menu: (
        <>
          <MenuSeparator />
          <MenuItem onClick={reset}>Reset</MenuItem>
        </>
      ),
    },
  ];
  return (
    <ToolRow
      label="Crop"
      tools={tools}
      trailing={
        <button className="btn small strong" onClick={onDone}>
          Done
        </button>
      }
    />
  );
}

function Guides({ geom, scale, formatWidth }: { geom: SpreadGeometry; scale: number; formatWidth: number }) {
  const pad = geom.bleed;
  const s = (v: number) => (v + pad) * scale;
  const lines: React.ReactNode[] = [];
  // trim (only printed pages)
  if (geom.cover) {
    lines.push(<div key="trim" className="guide trim" style={{ left: s(0), top: s(0), width: geom.w * scale, height: geom.h * scale }} />);
  } else {
    const leftOff = geom.inactive.some((r) => r.x === 0);
    const rightOff = geom.inactive.some((r) => r.x > 0);
    const x0 = leftOff ? formatWidth : 0;
    const x1 = rightOff ? formatWidth : 2 * formatWidth;
    lines.push(<div key="trim" className="guide trim" style={{ left: s(x0), top: s(0), width: (x1 - x0) * scale, height: geom.h * scale }} />);
  }
  if (geom.cover) {
    const c = geom.cover;
    for (const [k, x] of [["s1", c.spine.x], ["s2", c.spine.x + c.spine.w]] as const) {
      lines.push(<div key={k} className="guide fold" style={{ left: s(x), top: s(-pad), height: (geom.h + 2 * pad) * scale }} />);
    }
    if (c.flap > 0) {
      for (const [k, x] of [["f1", c.back.x], ["f2", c.front.x + c.front.w]] as const) {
        lines.push(<div key={k} className="guide fold" style={{ left: s(x), top: s(-pad), height: (geom.h + 2 * pad) * scale }} />);
      }
    }
    for (const r of [c.back, c.front]) {
      lines.push(
        <div
          key={`safe${r.x}`}
          className="guide safe"
          style={{ left: s(r.x + c.safe), top: s(c.safe), width: (r.w - 2 * c.safe) * scale, height: (geom.h - 2 * c.safe) * scale }}
        />,
      );
    }
  } else {
    lines.push(<div key="gutter" className="guide gutter" style={{ left: s(formatWidth), top: s(-pad), height: (geom.h + 2 * pad) * scale }} />);
    const sides: [number, number, number][] = [
      [SAFE_OUT, formatWidth - SAFE_GUTTER, 0],
      [formatWidth + SAFE_GUTTER, 2 * formatWidth - SAFE_OUT, 1],
    ];
    for (const [x0, x1, i] of sides) {
      if (geom.inactive.some((r) => (i === 0 ? r.x === 0 : r.x > 0))) continue;
      lines.push(
        <div key={`safe${i}`} className="guide safe" style={{ left: s(x0), top: s(SAFE_OUT), width: (x1 - x0) * scale, height: (geom.h - 2 * SAFE_OUT) * scale }} />,
      );
    }
  }
  return <div className="guides">{lines}</div>;
}

function PageLabels({
  geom,
  scale,
  pad,
  project,
  index,
  isCover,
  width,
}: {
  geom: SpreadGeometry;
  scale: number;
  pad: number;
  project: { spreads: unknown[]; format: { width: number } };
  index: number;
  isCover: boolean;
  width: number;
}) {
  if (isCover && geom.cover) {
    const c = geom.cover;
    const label = (r: { x: number; w: number }, text: string) => (
      <span key={text} style={{ left: (r.x + pad) * scale, width: r.w * scale }}>
        {text}
      </span>
    );
    return (
      <div className="page-labels" style={{ width }}>
        {label(c.back, "Back cover")}
        {c.spine.w * scale > 30 && label(c.spine, "Spine")}
        {label(c.front, "Front cover")}
      </div>
    );
  }
  const n = project.spreads.length;
  const W = project.format.width;
  const left = index === 0 ? null : 2 * index;
  const right = index === n - 1 ? null : 2 * index + 1;
  return (
    <div className="page-labels" style={{ width }}>
      <span style={{ left: pad * scale, width: W * scale }}>{left ? `Page ${left}` : ""}</span>
      <span style={{ left: (W + pad) * scale, width: W * scale }}>{right ? `Page ${right}` : ""}</span>
    </div>
  );
}

/** In-place text editing; mirrors the frame's typography. */
function TextEditor({ frame, scale, onDone }: { frame: Frame; scale: number; onDone: (value: string) => void }) {
  const t = frame.text!;
  const [value, setValue] = useState(t.text);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);
  const finish = () => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  const lh = t.size * t.lineHeight * scale;
  return (
    <textarea
      ref={ref}
      className="text-editor"
      aria-label="Text"
      value={value}
      spellCheck
      onChange={(e) => setValue(e.target.value)}
      onBlur={finish}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          e.stopPropagation();
          finish();
        }
      }}
      style={{
        fontFamily: cssFont(t),
        fontSize: t.size * scale,
        lineHeight: `${lh}px`,
        color: t.color,
        textAlign: t.align,
        // As tall as the box, or as what has been typed so far.
        height: Math.max(frame.h, textHeight(layout({ ...t, text: value }, frame.w), t)) * scale,
      }}
    />
  );
}

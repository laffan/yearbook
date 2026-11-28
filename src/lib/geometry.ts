// Geometry helpers mirroring crates/yearbook-core/src/{placement,layout}.rs.

import type { CoverGeom, Crop, Format, Frame, Rect } from "./types";

export const PT_PER_IN = 72;
export const PT_PER_MM = 72 / 25.4;

export type Side = "left" | "right";

/** Smallest image scale (pt per px) that covers a w×h frame at rotation. */
export function coverScale(w: number, h: number, iw: number, ih: number, rotDeg: number): number {
  const r = (rotDeg * Math.PI) / 180;
  const s = Math.abs(Math.sin(r));
  const c = Math.abs(Math.cos(r));
  return Math.max((w * c + h * s) / iw, (w * s + h * c) / ih);
}

export function imageScale(f: Pick<Frame, "w" | "h" | "crop">, iw: number, ih: number): number {
  return coverScale(f.w, f.h, iw, ih, f.crop.rotation) * f.crop.zoom;
}

export function effectiveDpi(f: Pick<Frame, "w" | "h" | "crop">, iw: number, ih: number): number {
  return 72 / imageScale(f, iw, ih);
}

export function activeSides(spreadCount: number, index: number): Side[] {
  if (spreadCount <= 0 || index >= spreadCount) return [];
  if (spreadCount === 1) return ["right"];
  if (index === 0) return ["right"];
  if (index === spreadCount - 1) return ["left"];
  return ["left", "right"];
}

export function pageNumber(spreadCount: number, index: number, side: Side): number | null {
  if (!activeSides(spreadCount, index).includes(side)) return null;
  return side === "left" ? 2 * index : 2 * index + 1;
}

export function spreadLabel(spreadCount: number, index: number): string {
  const l = pageNumber(spreadCount, index, "left");
  const r = pageNumber(spreadCount, index, "right");
  if (l && r) return `${l}–${r}`;
  return String(l ?? r ?? "");
}

export function pageTrim(f: Format, side: Side): Rect {
  return side === "left" ? { x: 0, y: 0, w: f.width, h: f.height } : { x: f.width, y: 0, w: f.width, h: f.height };
}

export function pageBleed(f: Format, side: Side): Rect {
  const t = pageTrim(f, side);
  const b = f.bleed;
  return side === "left"
    ? { x: t.x - b, y: t.y - b, w: t.w + b, h: t.h + 2 * b }
    : { x: t.x, y: t.y - b, w: t.w + b, h: t.h + 2 * b };
}

/** Canvas (trim) size and bleed for a spread or the cover. */
export function canvasGeometry(
  format: Format,
  cover: CoverGeom | null,
  isCover: boolean,
): { w: number; h: number; bleed: number } {
  if (isCover && cover) return { w: cover.width, h: cover.height, bleed: cover.bleed };
  return { w: format.width * 2, h: format.height, bleed: format.bleed };
}

export function rotatePoint(x: number, y: number, deg: number): [number, number] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [x * c - y * s, x * s + y * c];
}

/** Point in spread coordinates → frame-local coordinates (0..w, 0..h). */
export function spreadToFrame(f: Rect & { rotation: number }, x: number, y: number): [number, number] {
  const cx = f.x + f.w / 2;
  const cy = f.y + f.h / 2;
  const [lx, ly] = rotatePoint(x - cx, y - cy, -f.rotation);
  return [lx + f.w / 2, ly + f.h / 2];
}

export function frameContains(f: Rect & { rotation: number }, x: number, y: number): boolean {
  const [lx, ly] = spreadToFrame(f, x, y);
  return lx >= 0 && ly >= 0 && lx <= f.w && ly <= f.h;
}

/** Image centre in spread coordinates for a placed photo. */
export function imageCentre(f: Frame): [number, number] {
  const [dx, dy] = rotatePoint(f.crop.x * f.w, f.crop.y * f.h, f.rotation);
  return [f.x + f.w / 2 + dx, f.y + f.h / 2 + dy];
}

/**
 * When the frame (mask) changes but the image should stay where it is on the
 * page, compute the crop for the new frame geometry.
 */
export function cropKeepingImage(
  before: Frame,
  after: Rect & { rotation: number },
  iw: number,
  ih: number,
): Crop {
  const absScale = imageScale(before, iw, ih);
  const [icx, icy] = imageCentre(before);
  const imgRot = before.rotation + before.crop.rotation;
  const crop: Crop = { ...before.crop, rotation: imgRot - after.rotation };
  const base = coverScale(after.w, after.h, iw, ih, crop.rotation);
  crop.zoom = absScale / base;
  const [lx, ly] = spreadToFrame(after, icx, icy);
  crop.x = (lx - after.w / 2) / after.w;
  crop.y = (ly - after.h / 2) / after.h;
  return crop;
}

/** Keep an unrotated image covering the frame by clamping the offsets. */
export function clampCrop(f: Pick<Frame, "w" | "h">, crop: Crop, iw: number, ih: number): Crop {
  if (crop.rotation % 360 !== 0 || crop.zoom < 1) return crop;
  const s = coverScale(f.w, f.h, iw, ih, 0) * crop.zoom;
  const maxX = Math.max(0, (iw * s - f.w) / 2 / f.w);
  const maxY = Math.max(0, (ih * s - f.h) / 2 / f.h);
  return {
    ...crop,
    x: Math.min(maxX, Math.max(-maxX, crop.x)),
    y: Math.min(maxY, Math.max(-maxY, crop.y)),
  };
}

export type Units = "in" | "mm";

export function fmtLength(pt: number, units: Units, digits?: number): string {
  if (units === "mm") return `${(pt / PT_PER_MM).toFixed(digits ?? 1)} mm`;
  return `${(pt / PT_PER_IN).toFixed(digits ?? 3).replace(/\.?0+$/, "")} in`;
}

export function toPt(value: number, units: Units): number {
  return units === "mm" ? value * PT_PER_MM : value * PT_PER_IN;
}

export function fromPt(pt: number, units: Units): number {
  return units === "mm" ? pt / PT_PER_MM : pt / PT_PER_IN;
}

// What the toolbars, the menu bar and the keyboard shortcuts do to the open
// book. Each is one undo step.

import { currentSpread, useStore, usedCounts } from "../store";
import { call, pickAndImport } from "./api";
import { explain } from "./errors";
import { layout } from "./fonts";
import { pageTrim } from "./geometry";
import { addToProject, photoCount, runImport } from "./importPhotos";
import { textHeight } from "./text";
import type { Frame, Op, Spread, TextContent } from "./types";

const store = () => useStore.getState();

export function selectedFrame(s = store()): Frame | null {
  return currentSpread(s)?.frames.find((f) => f.id === s.selectedFrameId) ?? null;
}

/** Wait for a call to the core. If it fails, say why; the result is null. */
export async function attempt<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (e) {
    store().toast(explain(e), "error");
    return null;
  }
}

/** Apply ops that make something new, and return its id. */
async function create(op: Op, key: "frameId" | "spreadId"): Promise<string | null> {
  const r = await store().apply([op]);
  return (r?.[0]?.[key] as string | undefined) ?? null;
}

// ---- spreads ----------------------------------------------------------------

/** The first and last spreads stay in place; the cover is not a page. */
export function canMoveOrDelete(spreadId: string | null, s = store()): boolean {
  const i = s.project?.spreads.findIndex((x) => x.id === spreadId) ?? -1;
  return i > 0 && i < (s.project?.spreads.length ?? 0) - 1;
}

export async function duplicateSpread(spreadId: string) {
  const id = await create({ op: "duplicateSpread", spreadId }, "spreadId");
  if (id) store().setSpread(id);
}

export async function deleteSpread(spreadId: string) {
  if (await store().apply([{ op: "deleteSpread", spreadId }])) store().toastUndo("Spread deleted", spreadId);
}

export function moveSpread(spreadId: string, by: 1 | -1) {
  const { project, apply } = store();
  if (!project) return;
  const index = project.spreads.findIndex((s) => s.id === spreadId) + by;
  if (index < 1 || index > project.spreads.length - 2) return;
  void apply([{ op: "moveSpread", spreadId, index }]);
}

/** Go to the next or previous spread. Returns the id of the one showing. */
export function stepSpread(by: 1 | -1): string | null {
  const { project, spreadId, setSpread } = store();
  if (!project) return null;
  const list = [...(project.cover ? [project.cover.id] : []), ...project.spreads.map((x) => x.id)];
  const next = list[Math.min(list.length - 1, Math.max(0, list.indexOf(spreadId ?? "") + by))];
  if (next !== spreadId) setSpread(next);
  return next;
}

export async function autofillSpread() {
  const { apply, toast, spreadId } = store();
  if (!spreadId) return;
  const r = await apply([{ op: "autoFill", spreadIds: [spreadId] }]);
  if (!r) return;
  const filled = (r[0]?.filled as number) ?? 0;
  toast(filled ? `Placed ${photoCount(filled)}` : "There are no empty frames here, or no unused photos.");
}

// ---- frames -----------------------------------------------------------------

export async function duplicateFrame(frameId: string) {
  const id = await create({ op: "duplicateFrame", frameId }, "frameId");
  if (id) store().select(id);
}

export function deleteFrame(frameId: string) {
  void store().apply([{ op: "deleteFrame", frameId }]);
}

export function setText(patch: Partial<TextContent>) {
  const f = selectedFrame();
  if (f?.text) void store().apply([{ op: "updateText", frameId: f.id, ...patch }]);
}

export const stepTextSize = (t: TextContent, by: 1 | -1) => setText({ size: Math.max(4, Math.round((t.size + by) * 10) / 10) });

/** A text box in the middle of the right page (the left one on the last
 * spread, the front of the cover), ready for typing. */
export async function addText() {
  const { project, info, select, setEditingText } = store();
  const spread = currentSpread(store());
  if (!project || !spread) return;
  const last = project.spreads[project.spreads.length - 1].id === spread.id;
  const area = project.cover?.id === spread.id && info?.cover ? info.cover.front : pageTrim(project.format, last ? "left" : "right");
  const t = { text: "Your text", font: "lato", bold: false, italic: false, size: 28, color: "#222222", align: "center" as const, lineHeight: 1.25 };
  const w = area.w * 0.7;
  const h = textHeight(layout(t, w), t) + 4;
  const id = await create({ op: "addText", spreadId: spread.id, x: area.x + (area.w - w) / 2, y: area.y + area.h * 0.42, w, h, ...t }, "frameId");
  if (id) {
    select(id);
    setEditingText(id);
  }
}

// ---- photos -----------------------------------------------------------------

/** Pick photos (or a folder) and add them to the open book or album. */
export async function importPhotos(folder = false) {
  const { view, toast } = store();
  if (view.name === "home") return;
  const albumId = view.name === "album" ? view.albumId : null;
  const r = await runImport((onProgress) => pickAndImport(albumId, { folder, onProgress }));
  if (!r || r.ids.length === 0) return;
  if (albumId) reportAlbumImport(r);
  else if (view.name === "editor") await addToProject(r.ids);
  else toast(`Imported ${photoCount(r.added)}`, "success");
}

export function reportAlbumImport(r: { added: number; existing: number }) {
  store().toast(`Imported ${photoCount(r.added)}${r.existing ? `, ${r.existing} already in the library` : ""}`, "success");
}

/** Take photos out of the book's tray, and off any page they are on. */
export async function removeFromBook(photoIds: string[]): Promise<boolean> {
  const { project, apply, toastUndo } = store();
  const used = usedCounts(project);
  const placed = photoIds.filter((id) => used.has(id)).length;
  if (!(await apply([{ op: "removePhotos", photoIds }]))) return false;
  const from = placed ? ` and from ${placed === 1 && photoIds.length === 1 ? "its page" : "the pages"}` : "";
  toastUndo(`Removed ${photoCount(photoIds.length)} from the book${from}`);
  return true;
}

export async function removeFromAlbum(albumId: string, photoIds: string[]) {
  if (!(await attempt(call("album.removePhotos", { albumId, photoIds })))) return;
  await store().refreshLibrary();
  store().toast(`Removed ${photoCount(photoIds.length)} from the album`, "info", {
    label: "Undo",
    run: async () => {
      await attempt(call("album.addPhotos", { albumId, photoIds }));
      await store().refreshLibrary();
    },
  });
}

interface Page {
  side: "left" | "right" | "back" | "front";
  x: number;
  w: number;
}

/** The printed pages of a spread, in reading order (the front cover first). */
function printedPages(spread: Spread): Page[] {
  const { project, info } = store();
  if (!project) return [];
  if (project.cover?.id === spread.id) {
    if (!info?.cover) return [];
    const { front, back } = info.cover;
    return [
      { side: "front", ...front },
      { side: "back", ...back },
    ];
  }
  const i = project.spreads.findIndex((s) => s.id === spread.id);
  const w = project.format.width;
  return [
    ...(i > 0 ? [{ side: "left" as const, x: 0, w }] : []),
    ...(i < project.spreads.length - 1 ? [{ side: "right" as const, x: w, w }] : []),
  ];
}

const overlaps = (f: Frame, p: Page) => f.x + f.w > p.x + p.w * 0.05 && f.x < p.x + p.w * 0.95;

/** The page template with `count` slots whose shapes suit these photos best. */
function bestTemplate(photoIds: string[]) {
  const { templates, photos } = store();
  const wanted = photoIds.map((id) => {
    const p = photos.get(id);
    return Math.log(p ? p.width / p.height : 1.5);
  });
  const fit = (aspects: number[]) => aspects.reduce((sum, a, i) => sum + Math.abs(Math.log(a) - (wanted[i] ?? 0)), 0);
  return templates
    .filter((t) => t.scope === "page" && !t.bleed && t.photoCount === photoIds.length)
    .sort((a, b) => fit(a.aspects) - fit(b.aspects))[0];
}

/**
 * Put several photos on the current spread: first into its empty frames,
 * starting with the one at `x` (or the first), then onto blank pages, which
 * get a layout with as many frames. Returns the photos that did not fit.
 */
export async function placePhotos(photoIds: string[], at?: { frameId: string | null; x: number }): Promise<string[]> {
  const { apply, toast, templates } = store();
  const spread = currentSpread(store());
  if (!spread || photoIds.length === 0) return photoIds;
  const ops: Op[] = [];
  let left = [...photoIds];

  const empty = spread.frames.filter((f) => !f.photoId && !f.text);
  const first = Math.max(0, empty.findIndex((f) => f.id === at?.frameId));
  for (const f of [...empty.slice(first), ...empty.slice(0, first)]) {
    const photoId = left.shift();
    if (!photoId) break;
    ops.push({ op: "placePhoto", frameId: f.id, photoId });
  }

  let blank = printedPages(spread).filter((p) => !spread.frames.some((f) => !f.text && overlaps(f, p)));
  if (at) blank = blank.sort((a, b) => Number(at.x < a.x || at.x > a.x + a.w) - Number(at.x < b.x || at.x > b.x + b.w));
  const counts = [...new Set(templates.filter((t) => t.scope === "page" && !t.bleed).map((t) => t.photoCount))].filter((n) => n > 0);
  blank.forEach((page, i) => {
    if (left.length === 0) return;
    // Dropped on a page: fill that one first. Otherwise share them out.
    const share = at || page.side === "front" || page.side === "back" ? left.length : Math.ceil(left.length / (blank.length - i));
    const n = Math.max(0, ...counts.filter((c) => c <= share));
    const template = n ? bestTemplate(left.slice(0, n)) : undefined;
    if (!template) return;
    ops.push({ op: "applyTemplate", spreadId: spread.id, side: page.side, templateId: template.id, photoIds: left.slice(0, n) });
    left = left.slice(n);
  });

  if (ops.length === 0) {
    toast("There are no empty frames on these pages. Change the layout or add a spread, then place the photos again.");
    return photoIds;
  }
  if (!(await apply(ops))) return photoIds;
  const placed = photoIds.length - left.length;
  toast(
    left.length
      ? `Placed ${photoCount(placed)}. ${left.length === 1 ? "1 did" : `${left.length} did`} not fit and ${left.length === 1 ? "is" : "are"} still selected.`
      : `Placed ${photoCount(placed)}`,
    left.length ? "info" : "success",
  );
  return left;
}

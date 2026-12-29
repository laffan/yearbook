import { create } from "zustand";
import { call } from "./lib/api";
import type {
  BlurbPaper,
  BlurbProduct,
  Library,
  Op,
  Photo,
  Project,
  ProjectInfo,
  ProjectSummary,
  TemplateInfo,
} from "./lib/types";
import { peekPhotos } from "./lib/editorLayout";
import { explain } from "./lib/errors";
import type { Units } from "./lib/geometry";

export type View = { name: "home" } | { name: "album"; albumId: string } | { name: "editor"; projectId: string };

export interface Toast {
  id: number;
  message: string;
  kind: "info" | "error" | "success";
  action?: { label: string; run: () => void };
  /** Only true of the book at this revision: any later change removes it. */
  revision?: number;
}

/** Dialogs and panels that can be opened from more than one place. */
export type Dialog = "newBook" | "newAlbum" | "addPhotos" | "addSpread" | "layout" | "arrange" | "export";

export const ZOOM_LIMITS: [number, number] = [0.5, 6];

interface ApplyResult {
  project: Project;
  results: Record<string, unknown>[];
  canUndo: boolean;
  canRedo: boolean;
}

interface State {
  ready: boolean;
  library: Library;
  photos: Map<string, Photo>;
  projects: ProjectSummary[];
  view: View;
  project: Project | null;
  info: ProjectInfo | null;
  templates: TemplateInfo[];
  canUndo: boolean;
  canRedo: boolean;
  spreadId: string | null;
  selectedFrameId: string | null;
  maskFrameId: string | null;
  /** Text box currently being edited in place. */
  editingTextId: string | null;
  units: Units;
  showGuides: boolean;
  /** 1 fits the spread in the window. */
  zoom: number;
  dialog: Dialog | null;
  /** Photos ticked in the tray's Select mode; null outside it. */
  traySelection: ReadonlySet<string> | null;
  toasts: Toast[];
  busy: { message: string; progress?: number } | null;
  blurb: { products: BlurbProduct[]; papers: BlurbPaper[] } | null;

  init(): Promise<void>;
  refreshLibrary(): Promise<void>;
  refreshProjects(): Promise<void>;
  go(view: View): void;
  openProject(id: string): Promise<void>;
  reloadProject(): Promise<void>;
  apply(ops: Op[]): Promise<Record<string, unknown>[] | null>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  setSpread(id: string | null): void;
  select(frameId: string | null): void;
  enterMask(frameId: string | null): void;
  setEditingText(frameId: string | null): void;
  setUnits(u: Units): void;
  setShowGuides(v: boolean): void;
  setZoom(zoom: number): void;
  openDialog(dialog: Dialog | null): void;
  setTraySelection(ids: ReadonlySet<string> | null): void;
  toast(message: string, kind?: Toast["kind"], action?: Toast["action"]): void;
  /** Report the change just made to the book, with a button that undoes it
   * (and goes back to `spreadId`). */
  toastUndo(message: string, spreadId?: string): void;
  dismissToast(id: number): void;
  setBusy(b: State["busy"]): void;
}

let toastSeq = 1;

/** Writes from this window that have not returned yet (used to tell our own
 * revisions apart from changes made by other processes). */
export const localWrites = { pending: 0, lastAt: 0 };

async function tracked<T>(p: Promise<T>): Promise<T> {
  localWrites.pending++;
  try {
    return await p;
  } finally {
    localWrites.pending--;
    localWrites.lastAt = Date.now();
  }
}

function photoMap(lib: Library): Map<string, Photo> {
  return new Map(lib.photos.map((p) => [p.id, p]));
}

function storedUnits(): Units {
  try {
    return localStorage.getItem("yearbook.units") === "mm" ? "mm" : "in";
  } catch {
    return "in";
  }
}

export const useStore = create<State>((set, get) => ({
  ready: false,
  library: { version: 1, photos: [], albums: [] },
  photos: new Map(),
  projects: [],
  view: { name: "home" },
  project: null,
  info: null,
  templates: [],
  canUndo: false,
  canRedo: false,
  spreadId: null,
  selectedFrameId: null,
  maskFrameId: null,
  editingTextId: null,
  units: storedUnits(),
  showGuides: true,
  zoom: 1,
  dialog: null,
  traySelection: null,
  toasts: [],
  busy: null,
  blurb: null,

  async init() {
    const [library, projects, blurb] = await Promise.all([
      call<Library>("library.get"),
      call<ProjectSummary[]>("project.list"),
      call<{ products: BlurbProduct[]; papers: BlurbPaper[] }>("blurb.products"),
    ]);
    set({ library, photos: photoMap(library), projects, blurb, ready: true });
  },

  async refreshLibrary() {
    const library = await call<Library>("library.get");
    set({ library, photos: photoMap(library) });
  },

  async refreshProjects() {
    set({ projects: await call<ProjectSummary[]>("project.list") });
  },

  go(view) {
    if (view.name !== "editor") {
      set({ project: null, info: null, spreadId: null, selectedFrameId: null, maskFrameId: null, editingTextId: null, traySelection: null });
      void get().refreshProjects();
    }
    set((s) => ({ view, dialog: null, toasts: s.toasts.filter((t) => !t.action) }));
  },

  async openProject(id) {
    const loaded = await Promise.all([
      call<Project>("project.get", { projectId: id }),
      call<ProjectInfo>("project.info", { projectId: id }),
      call<TemplateInfo[]>("templates.list", { projectId: id }),
    ]).catch((e) => {
      get().toast(explain(e), "error");
      void get().refreshProjects();
    });
    if (!loaded) return;
    const [project, info, templates] = loaded;
    peekPhotos(project.photoIds.length === 0);
    set((s) => ({
      view: { name: "editor", projectId: id },
      project,
      info,
      templates,
      canUndo: false,
      canRedo: false,
      spreadId: project.spreads[0]?.id ?? null,
      selectedFrameId: null,
      maskFrameId: null,
      editingTextId: null,
      zoom: 1,
      dialog: null,
      traySelection: null,
      toasts: s.toasts.filter((t) => !t.action),
    }));
  },

  async reloadProject() {
    const p = get().project;
    if (!p) return;
    const [project, info] = await Promise.all([
      call<Project>("project.get", { projectId: p.id }),
      call<ProjectInfo>("project.info", { projectId: p.id }),
    ]);
    await get().refreshLibrary();
    set((s) => ({
      project,
      info,
      toasts: s.toasts.filter((t) => t.revision === undefined || t.revision === project.revision),
      spreadId: project.spreads.some((x) => x.id === s.spreadId) || project.cover?.id === s.spreadId
        ? s.spreadId
        : project.spreads[0]?.id ?? null,
    }));
  },

  async apply(ops) {
    const p = get().project;
    if (!p || ops.length === 0) return null;
    try {
      const r = await tracked(call<ApplyResult>("project.apply", { projectId: p.id, ops }));
      afterChange(set, get, r.project, r.canUndo, r.canRedo);
      return r.results;
    } catch (e) {
      get().toast(explain(e), "error");
      return null;
    }
  },

  async undo() {
    if (get().canUndo) await step(set, get, "project.undo");
  },

  async redo() {
    if (get().canRedo) await step(set, get, "project.redo");
  },

  setSpread(id) {
    set({ spreadId: id, selectedFrameId: null, maskFrameId: null, editingTextId: null });
  },
  setEditingText(editingTextId) {
    set({ editingTextId, maskFrameId: null });
  },
  select(frameId) {
    set({ selectedFrameId: frameId, maskFrameId: frameId === get().maskFrameId ? frameId : null });
  },
  enterMask(frameId) {
    set({ maskFrameId: frameId, selectedFrameId: frameId ?? get().selectedFrameId });
  },
  setUnits(units) {
    try {
      localStorage.setItem("yearbook.units", units);
    } catch {
      /* ignore */
    }
    set({ units });
  },
  setShowGuides(showGuides) {
    set({ showGuides });
  },
  setZoom(zoom) {
    set({ zoom: Math.min(ZOOM_LIMITS[1], Math.max(ZOOM_LIMITS[0], zoom)) });
  },
  openDialog(dialog) {
    set({ dialog });
  },
  setTraySelection(traySelection) {
    set({ traySelection });
  },
  toast(message, kind = "info", action) {
    addToast(set, get, { message, kind, action });
  },
  toastUndo(message, spreadId) {
    addToast(set, get, {
      message,
      kind: "info",
      revision: get().project?.revision,
      action: { label: "Undo", run: () => void get().undo().then(() => spreadId && get().setSpread(spreadId)) },
    });
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
  setBusy(busy) {
    set({ busy });
  },
}));

function addToast(set: (fn: (s: State) => Partial<State>) => void, get: () => State, toast: Omit<Toast, "id">) {
  const id = toastSeq++;
  set((s) => ({ toasts: [...s.toasts, { ...toast, id }] }));
  // Long enough to read; longer when there is something to press.
  const ms = toast.action ? 10000 : toast.kind === "error" ? Math.max(6000, toast.message.length * 90) : 3500;
  setTimeout(() => get().dismissToast(id), ms);
}

/** Undo or redo. */
async function step(set: Parameters<typeof afterChange>[0], get: () => State, method: "project.undo" | "project.redo") {
  const p = get().project;
  if (!p) return;
  try {
    const r = await tracked(call<ApplyResult>(method, { projectId: p.id }));
    afterChange(set, get, r.project, r.canUndo, r.canRedo);
  } catch (e) {
    get().toast(explain(e), "error");
  }
}

function afterChange(
  set: (partial: Partial<State> | ((s: State) => Partial<State>)) => void,
  get: () => State,
  project: Project,
  canUndo: boolean,
  canRedo: boolean,
) {
  const s = get();
  const ids = new Set([...project.spreads.map((x) => x.id), project.cover?.id].filter(Boolean) as string[]);
  let spreadId = s.spreadId;
  if (!spreadId || !ids.has(spreadId)) {
    const oldIndex = s.project?.spreads.findIndex((x) => x.id === spreadId) ?? 0;
    spreadId = project.spreads[Math.min(Math.max(0, oldIndex), project.spreads.length - 1)]?.id ?? null;
  }
  const allFrames = new Set(
    [...project.spreads, ...(project.cover ? [project.cover] : [])].flatMap((x) => x.frames.map((f) => f.id)),
  );
  set({
    project,
    canUndo,
    canRedo,
    spreadId,
    toasts: s.toasts.filter((t) => t.revision === undefined || t.revision === project.revision),
    selectedFrameId: s.selectedFrameId && allFrames.has(s.selectedFrameId) ? s.selectedFrameId : null,
    maskFrameId: s.maskFrameId && allFrames.has(s.maskFrameId) ? s.maskFrameId : null,
  });
  // Page count, cover and used-photo info are derived on the Rust side.
  void call<ProjectInfo>("project.info", { projectId: project.id }).then((info) => {
    if (get().project?.id === project.id) set({ info });
  });
  if (s.project && (s.project.layout.margin !== project.layout.margin || s.project.layout.gap !== project.layout.gap)) {
    void call<TemplateInfo[]>("templates.list", { projectId: project.id }).then((templates) => set({ templates }));
  }
}

/** Selector helpers */
export function currentSpread(s: State) {
  const p = s.project;
  if (!p || !s.spreadId) return null;
  if (p.cover?.id === s.spreadId) return p.cover;
  return p.spreads.find((x) => x.id === s.spreadId) ?? null;
}

export function usedCounts(p: Project | null): Map<string, number> {
  const m = new Map<string, number>();
  if (!p) return m;
  for (const s of [...(p.cover ? [p.cover] : []), ...p.spreads]) {
    for (const f of s.frames) if (f.photoId) m.set(f.photoId, (m.get(f.photoId) ?? 0) + 1);
  }
  return m;
}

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
import type { Units } from "./lib/geometry";

export type View = { name: "home" } | { name: "album"; albumId: string } | { name: "editor"; projectId: string };

export interface Toast {
  id: number;
  message: string;
  kind: "info" | "error" | "success";
}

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
  /** Widths (px) of the photo column and the spread navigator. */
  columns: { left: number; right: number };
  showGuides: boolean;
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
  setColumns(c: { left: number; right: number }): void;
  setShowGuides(v: boolean): void;
  toast(message: string, kind?: Toast["kind"]): void;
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

export const DEFAULT_COLUMNS = { left: 248, right: 172 };

function storedColumns(): { left: number; right: number } {
  try {
    const v = JSON.parse(localStorage.getItem("yearbook.columns") ?? "");
    if (typeof v?.left === "number" && typeof v?.right === "number") return v;
  } catch {
    /* ignore */
  }
  return DEFAULT_COLUMNS;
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
  columns: storedColumns(),
  showGuides: true,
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
      set({ project: null, info: null, spreadId: null, selectedFrameId: null, maskFrameId: null });
      void get().refreshProjects();
    }
    set({ view });
  },

  async openProject(id) {
    const [project, info, templates] = await Promise.all([
      call<Project>("project.get", { projectId: id }),
      call<ProjectInfo>("project.info", { projectId: id }),
      call<TemplateInfo[]>("templates.list", { projectId: id }),
    ]);
    set({
      view: { name: "editor", projectId: id },
      project,
      info,
      templates,
      canUndo: false,
      canRedo: false,
      spreadId: project.spreads[0]?.id ?? null,
      selectedFrameId: null,
      maskFrameId: null,
    });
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
      get().toast((e as Error).message, "error");
      return null;
    }
  },

  async undo() {
    const p = get().project;
    if (!p) return;
    const r = await tracked(call<ApplyResult>("project.undo", { projectId: p.id }));
    afterChange(set, get, r.project, r.canUndo, r.canRedo);
  },

  async redo() {
    const p = get().project;
    if (!p) return;
    const r = await tracked(call<ApplyResult>("project.redo", { projectId: p.id }));
    afterChange(set, get, r.project, r.canUndo, r.canRedo);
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
  setColumns(columns) {
    try {
      localStorage.setItem("yearbook.columns", JSON.stringify(columns));
    } catch {
      /* ignore */
    }
    set({ columns });
  },
  setShowGuides(showGuides) {
    set({ showGuides });
  },
  toast(message, kind = "info") {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts, { id, message, kind }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === "error" ? 6000 : 3500);
  },
  setBusy(busy) {
    set({ busy });
  },
}));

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

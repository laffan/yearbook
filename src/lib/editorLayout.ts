// Which side panels the editor shows and how wide they are, remembered
// separately for wide windows and for narrow ones (iPad in portrait).

import { useSyncExternalStore } from "react";
import { create } from "zustand";

interface Sides<T> {
  left: T;
  right: T;
}

type Shape = "wide" | "narrow";
type PerShape<T> = Record<Shape, Sides<T>>;

const DEFAULT_COLUMNS: PerShape<number> = { wide: { left: 248, right: 172 }, narrow: { left: 220, right: 150 } };
/** Side by side, the panels leave less than half of a portrait iPad for the
 * page, so there the photo tray starts closed. */
const DEFAULT_PANELS: PerShape<boolean> = { wide: { left: true, right: true }, narrow: { left: false, right: true } };
export const COLUMN_LIMITS: Sides<[number, number]> = { left: [150, 520], right: [120, 420] };

const NARROW = "(orientation: portrait), (max-width: 900px)";

function read<T>(key: string): Partial<T> {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "") as Partial<T>) ?? {};
  } catch {
    return {};
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

// "yearbook.columns" held one { left, right } for every window shape.
const oldColumns = read<Sides<number>>("yearbook.columns");
const storedColumns = read<PerShape<number>>("yearbook.columnsByShape");
const storedPanels = read<PerShape<boolean>>("yearbook.panels");

interface LayoutState {
  columns: PerShape<number>;
  panels: PerShape<boolean>;
  /** Show the photo tray for now, without remembering it. */
  peekPhotos: boolean;
  set(patch: Partial<Pick<LayoutState, "columns" | "panels" | "peekPhotos">>): void;
}

const useLayoutStore = create<LayoutState>((set) => ({
  columns: {
    wide: { ...DEFAULT_COLUMNS.wide, ...oldColumns, ...storedColumns.wide },
    narrow: { ...DEFAULT_COLUMNS.narrow, ...storedColumns.narrow },
  },
  panels: {
    wide: { ...DEFAULT_PANELS.wide, ...storedPanels.wide },
    narrow: { ...DEFAULT_PANELS.narrow, ...storedPanels.narrow },
  },
  peekPhotos: false,
  set,
}));

/** A book without photos opens with the tray showing: it is where they are added. */
export const peekPhotos = (show: boolean) => useLayoutStore.getState().set({ peekPhotos: show });

function subscribe(changed: () => void) {
  const q = window.matchMedia(NARROW);
  q.addEventListener("change", changed);
  return () => q.removeEventListener("change", changed);
}

const currentShape = (): Shape => (window.matchMedia(NARROW).matches ? "narrow" : "wide");

export function useEditorLayout() {
  const shape = useSyncExternalStore(subscribe, currentShape);
  return layoutFor(shape, useLayoutStore());
}

/** The same, outside a component. */
export const editorLayout = () => layoutFor(currentShape(), useLayoutStore.getState());

export function onEditorLayoutChange(changed: () => void): () => void {
  const stop = [subscribe(changed), useLayoutStore.subscribe(changed)];
  return () => stop.forEach((fn) => fn());
}

function layoutFor(shape: Shape, state: LayoutState) {
  const columns = state.columns[shape];
  const panels = { ...state.panels[shape], ...(state.peekPhotos ? { left: true } : {}) };
  return {
    columns,
    panels,
    setColumn(side: keyof Sides<number>, width: number) {
      const [min, max] = COLUMN_LIMITS[side];
      const next = { ...state.columns, [shape]: { ...columns, [side]: Math.min(max, Math.max(min, width)) } };
      write("yearbook.columnsByShape", next);
      state.set({ columns: next });
    },
    resetColumn(side: keyof Sides<number>) {
      const next = { ...state.columns, [shape]: { ...columns, [side]: DEFAULT_COLUMNS[shape][side] } };
      write("yearbook.columnsByShape", next);
      state.set({ columns: next });
    },
    togglePanel(side: keyof Sides<boolean>) {
      const next = { ...state.panels, [shape]: { ...state.panels[shape], [side]: !panels[side] } };
      write("yearbook.panels", next);
      state.set({ panels: next, ...(side === "left" ? { peekPhotos: false } : {}) });
    },
  };
}

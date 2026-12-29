// Pointer-based drag and drop for photos (works with mouse, trackpad and
// touch on iPad, unlike HTML5 drag and drop inside a WKWebView).

import { create } from "zustand";
import { beginDrag } from "./drag";

export interface DragState {
  /** The one picked up. */
  photoId: string;
  /** All that come along, in the tray's order. */
  photoIds: string[];
  x: number;
  y: number;
}

type DropHandler = (photoIds: string[], clientX: number, clientY: number) => void;

interface DndStore {
  drag: DragState | null;
  set(drag: DragState | null): void;
}

export const useDnd = create<DndStore>((set) => ({
  drag: null,
  set: (drag) => set({ drag }),
}));

const dropTargets = new Map<string, DropHandler>();

/** Elements with `data-drop-target={key}` receive drops through `handler`. */
export function registerDropTarget(key: string, handler: DropHandler): () => void {
  dropTargets.set(key, handler);
  return () => {
    if (dropTargets.get(key) === handler) dropTargets.delete(key);
  };
}

/** Call from onPointerDown on a draggable photo. */
export function beginPhotoDrag(e: React.PointerEvent, photoId: string, photoIds: string[], onPickUp?: () => void) {
  const show = (x: number, y: number) => useDnd.getState().set({ photoId, photoIds, x, y });
  beginDrag(e, {
    start(x, y) {
      document.body.classList.add("dragging-photo");
      onPickUp?.();
      show(x, y);
    },
    move: show,
    drop(x, y) {
      const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop-target]");
      const handler = target ? dropTargets.get(target.dataset.dropTarget!) : undefined;
      handler?.(photoIds, x, y);
    },
    end() {
      document.body.classList.remove("dragging-photo");
      useDnd.getState().set(null);
    },
  });
}

// Pointer-based drag and drop for photos (works with mouse, trackpad and
// touch on iPad, unlike HTML5 drag and drop inside a WKWebView).

import { create } from "zustand";

export interface DragState {
  photoId: string;
  x: number;
  y: number;
}

type DropHandler = (photoId: string, clientX: number, clientY: number) => void;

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

const MOUSE_THRESHOLD = 4;
const TOUCH_HOLD_MS = 220;

/** Call from onPointerDown on a draggable photo. */
export function beginPhotoDrag(e: React.PointerEvent, photoId: string) {
  if (e.button !== 0) return;
  const startX = e.clientX;
  const startY = e.clientY;
  const isTouch = e.pointerType === "touch" || e.pointerType === "pen";
  let active = false;
  let armed = !isTouch;
  let holdTimer: number | undefined;
  const store = useDnd.getState();

  const preventScroll = (ev: TouchEvent) => {
    if (active || armed) ev.preventDefault();
  };

  const start = (x: number, y: number) => {
    active = true;
    document.body.classList.add("dragging-photo");
    store.set({ photoId, x, y });
  };

  if (isTouch) {
    holdTimer = window.setTimeout(() => {
      armed = true;
      start(startX, startY);
      navigator.vibrate?.(10);
    }, TOUCH_HOLD_MS);
    window.addEventListener("touchmove", preventScroll, { passive: false });
  }

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!active) {
      const d = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!armed) {
        // finger moved before the hold completed: it's a scroll
        if (d > 8) cleanup();
        return;
      }
      if (d < MOUSE_THRESHOLD) return;
      start(ev.clientX, ev.clientY);
    }
    useDnd.getState().set({ photoId, x: ev.clientX, y: ev.clientY });
  };

  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (active) {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const target = el?.closest<HTMLElement>("[data-drop-target]");
      const handler = target ? dropTargets.get(target.dataset.dropTarget!) : undefined;
      handler?.(photoId, ev.clientX, ev.clientY);
    }
    cleanup();
  };

  const cleanup = () => {
    window.clearTimeout(holdTimer);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("touchmove", preventScroll);
    document.body.classList.remove("dragging-photo");
    useDnd.getState().set(null);
  };
  const cancel = (ev: PointerEvent) => {
    if (ev.pointerId === e.pointerId && !active) cleanup();
  };

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
}

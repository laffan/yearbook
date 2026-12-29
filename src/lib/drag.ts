// One way to pick things up for the photo tray, the spread strip and Arrange
// spreads. Mouse and trackpad: press and move. Touch and Pencil: touch and
// hold, so that a swipe scrolls instead.

const MOUSE_THRESHOLD = 4;
const HOLD_MS = 220;
/** Movement that turns a touch into a scroll before the hold completes. */
const SCROLL_SLOP = 8;

export interface DragHandlers {
  /** Picked up. */
  start(x: number, y: number): void;
  move(x: number, y: number): void;
  /** Dropped after being picked up. */
  drop(x: number, y: number): void;
  /** Released without ever being picked up or scrolled. */
  tap?(): void;
  /** Always called last, whether dropped, tapped, scrolled or cancelled. */
  end?(): void;
}

let held = false;

/** True while something is picked up. */
export const isDragging = () => held;

/** Call from onPointerDown. */
export function beginDrag(e: React.PointerEvent, h: DragHandlers): void {
  if (e.button !== 0 || !e.isPrimary) return;
  const { pointerId, clientX: startX, clientY: startY } = e;
  const byHolding = e.pointerType !== "mouse";
  let active = false;
  let timer: number | undefined;

  const pickUp = (x: number, y: number) => {
    active = true;
    held = true;
    h.start(x, y);
  };
  if (byHolding) timer = window.setTimeout(() => pickUp(startX, startY), HOLD_MS);

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (!active) {
      const d = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (byHolding) {
        if (d > SCROLL_SLOP) finish();
        return;
      }
      if (d < MOUSE_THRESHOLD) return;
      pickUp(ev.clientX, ev.clientY);
    }
    h.move(ev.clientX, ev.clientY);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    try {
      if (active) h.drop(ev.clientX, ev.clientY);
      else h.tap?.();
    } finally {
      finish();
    }
  };
  // The system took the touch over (scrolling, a system gesture): no more
  // events will come for this pointer, so put the thing back.
  const cancel = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish();
  };
  const finish = () => {
    window.clearTimeout(timer);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    held = false;
    h.end?.();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
}

/**
 * Ref for the scrolling element around draggable items: stops it scrolling
 * once an item is picked up. The listener has to be there before the touch
 * starts, or WebKit ignores its preventDefault.
 */
export function dragSurface(el: HTMLElement | null) {
  if (!el) return;
  const guard = (ev: TouchEvent) => {
    if (held && ev.cancelable) ev.preventDefault();
  };
  el.addEventListener("touchmove", guard, { passive: false });
  return () => el.removeEventListener("touchmove", guard);
}

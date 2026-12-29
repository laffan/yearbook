// Zooming and panning the page: two fingers on iPad, pinch on a trackpad
// (WebKit's gesture events, or Ctrl+wheel in other browsers), and the zoom
// buttons and commands. What is under the fingers stays under them.

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useStore } from "../store";

type Point = [number, number];

export interface ZoomHost {
  /** Scrolls when the page is larger than the window. */
  scroller: RefObject<HTMLElement | null>;
  stage: RefObject<HTMLElement | null>;
  /** CSS pixels per point. */
  scale: number;
  /** Called when a pinch starts, to drop what one finger was doing. Returns
   * true if the pinch is for the photo being cropped. */
  onPinchStart: () => boolean;
  /** The photo being cropped: `factor` since the pinch started. */
  onCropPinch: (factor: number) => void;
}

export function useCanvasZoom(host: ZoomHost) {
  const h = useRef(host);
  h.current = host;
  /** Keep this place on the page (points) at this place in the window. */
  const anchor = useRef<{ page: Point; client: Point } | null>(null);
  const scaleShown = useRef(host.scale);
  /** The zoom when the pinch now going on began, and what it is for. */
  const pinch = useRef<{ crop: boolean; zoom: number } | null>(null);

  const pageAt = (x: number, y: number): Point => {
    const r = h.current.stage.current!.getBoundingClientRect();
    const k = scaleShown.current;
    return [(x - r.left) / k, (y - r.top) / k];
  };

  /** Scroll until the anchor is where it should be. */
  const settle = () => {
    const a = anchor.current;
    const { scroller, stage } = h.current;
    if (!a || !scroller.current || !stage.current) return;
    const r = stage.current.getBoundingClientRect();
    const k = scaleShown.current;
    scroller.current.scrollLeft += r.left + a.page[0] * k - a.client[0];
    scroller.current.scrollTop += r.top + a.page[1] * k - a.client[1];
  };

  useLayoutEffect(() => {
    if (scaleShown.current === host.scale) return;
    scaleShown.current = host.scale;
    settle();
    if (!pinch.current) anchor.current = null;
  }, [host.scale]);

  // Buttons and commands zoom about the middle of what is showing. This runs
  // when the zoom is set, before the page is drawn at the new size.
  useEffect(
    () =>
      useStore.subscribe((s, before) => {
        if (s.zoom === before.zoom || anchor.current || !h.current.stage.current) return;
        const r = h.current.scroller.current!.getBoundingClientRect();
        const client: Point = [r.left + r.width / 2, r.top + r.height / 2];
        anchor.current = { page: pageAt(...client), client };
      }),
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    const el = host.scroller.current;
    if (!el) return;
    let touches: { distance: number } | null = null;

    const begin = (client: Point) => {
      const crop = h.current.onPinchStart();
      pinch.current = { crop, zoom: useStore.getState().zoom };
      anchor.current = crop ? null : { page: pageAt(...client), client };
    };
    const change = (factor: number, client: Point) => {
      const p = pinch.current;
      if (!p) return;
      if (p.crop) {
        h.current.onCropPinch(factor);
        return;
      }
      if (anchor.current) anchor.current.client = client;
      const { zoom, setZoom } = useStore.getState();
      setZoom(p.zoom * factor);
      // Only moved, or at the limit: nothing will be drawn again.
      if (useStore.getState().zoom === zoom) settle();
    };
    const end = () => {
      pinch.current = null;
      anchor.current = null;
    };

    // ---- two fingers
    const two = (e: TouchEvent) => {
      const [a, b] = Array.from(e.touches).filter((t) => el.contains(t.target as Node));
      if (!a || !b) return null;
      return {
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        middle: [(a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2] as Point,
      };
    };
    const touchStart = (e: TouchEvent) => {
      const t = two(e);
      if (!t || touches) return;
      e.preventDefault();
      touches = { distance: Math.max(20, t.distance) };
      begin(t.middle);
    };
    const touchMove = (e: TouchEvent) => {
      if (!touches) return;
      const t = two(e);
      if (!t) return;
      e.preventDefault();
      change(t.distance / touches.distance, t.middle);
    };
    const touchEnd = (e: TouchEvent) => {
      if (!touches || two(e)) return;
      touches = null;
      end();
    };

    // ---- trackpad in WebKit; also sent for two fingers, handled above
    type GestureEvent = Event & { scale: number; clientX: number; clientY: number };
    const gestureStart = (e: Event) => {
      e.preventDefault();
      const { clientX, clientY } = e as GestureEvent;
      if (!touches) begin([clientX, clientY]);
    };
    const gestureChange = (e: Event) => {
      e.preventDefault();
      const { scale, clientX, clientY } = e as GestureEvent;
      if (!touches) change(scale, [clientX, clientY]);
    };
    const gestureEnd = (e: Event) => {
      e.preventDefault();
      if (!touches) end();
    };

    // ---- trackpad elsewhere: the wheel with Ctrl
    let wheelTimer: number | undefined;
    let wheelFactor = 1;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const client: Point = [e.clientX, e.clientY];
      if (!pinch.current) {
        begin(client);
        wheelFactor = 1;
      }
      wheelFactor *= Math.exp(-e.deltaY * 0.01);
      change(wheelFactor, client);
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(end, 200);
    };

    const on = <E extends Event>(type: string, fn: (e: E) => void) => {
      el.addEventListener(type, fn as EventListener, { passive: false });
      return () => el.removeEventListener(type, fn as EventListener);
    };
    const off = [
      on("touchstart", touchStart),
      on("touchmove", touchMove),
      on("touchend", touchEnd),
      on("touchcancel", touchEnd),
      on("gesturestart", gestureStart),
      on("gesturechange", gestureChange),
      on("gestureend", gestureEnd),
      on("wheel", wheel),
    ];
    return () => {
      window.clearTimeout(wheelTimer);
      off.forEach((fn) => fn());
    };
  }, [host.scroller]); // eslint-disable-line react-hooks/exhaustive-deps
}

// Dialogs, panels and menus open on top of the editor. The newest one gets
// Escape and keeps Tab inside itself, and the editor's commands wait until
// all of them are closed. Focus goes in when one opens and back when it closes.

import { useEffect, useRef, useState, type RefObject } from "react";

interface Layer {
  close: () => void;
  /** The page behind it is out of use while it is open. */
  blocks: boolean;
  element: () => HTMLElement | null;
}

const layers: Layer[] = [];
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());

/** Anything at all, including modes such as selecting photos in the tray. */
export const anyLayerOpen = () => layers.length > 0;
/** Something that takes the page behind it out of use. */
export const pageBlocked = () => layers.some((l) => l.blocks);

export function onLayersChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const FOCUSABLE = "button, input, select, textarea, a[href], [tabindex]";

export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden",
  );
}

function keepTabInside(e: KeyboardEvent, root: HTMLElement) {
  const list = focusables(root);
  if (list.length === 0) {
    e.preventDefault();
    root.focus();
    return;
  }
  const active = document.activeElement;
  const first = list[0];
  const last = list[list.length - 1];
  const outside = !root.contains(active) || active === root;
  if (e.shiftKey ? outside || active === first : outside || active === last) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

// Capture phase: runs before any other key handler in the page.
if (typeof window !== "undefined") {
  window.addEventListener(
    "keydown",
    (e) => {
      const top = layers[layers.length - 1];
      if (!top || e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        top.close();
      } else if (e.key === "Tab" && top.blocks) {
        const root = top.element();
        if (root) keepTabInside(e, root);
      }
    },
    true,
  );
}

/** Where focus was when each open layer appeared. */
const openers = new WeakMap<Element, Element | null>();

/**
 * Register a layer while the component is mounted (or while `open`). With
 * `ref`, its element also gets focus when it opens (unless something inside
 * already took it) and gives it back when it closes.
 */
export function useLayer(
  onClose: () => void,
  { open = true, blocks = true, ref }: { open?: boolean; blocks?: boolean; ref?: RefObject<HTMLElement | null> } = {},
): void {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // Read while rendering: an autofocused field takes focus before effects run.
  const [opener] = useState(() => document.activeElement);

  useEffect(() => {
    if (!open) return;
    const layer: Layer = { close: () => close.current(), blocks, element: () => ref?.current ?? null };
    layers.push(layer);
    changed();
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      changed();
    };
  }, [open, blocks, ref]);

  useEffect(() => {
    const el = ref?.current;
    if (!el) return;
    // A dialog opened from a menu: go back to what opened the menu.
    const menu = opener?.closest("[data-layer]");
    const back = menu && openers.has(menu) ? openers.get(menu)! : opener;
    openers.set(el, back);
    if (!el.contains(document.activeElement)) {
      const byKeyboard = opener?.matches(":focus-visible");
      const target = (el.getAttribute("role") === "menu" && byKeyboard && focusables(el)[0]) || el;
      target.focus({ preventScroll: true });
    }
    return () => {
      const now = document.activeElement;
      if (now && now !== document.body && !el.contains(now)) return; // moved on already
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    };
  }, [ref]); // eslint-disable-line react-hooks/exhaustive-deps
}

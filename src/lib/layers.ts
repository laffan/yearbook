// Dialogs, panels and menus open on top of the editor. The newest one gets
// Escape, and the editor's shortcuts wait until all of them are closed.

import { useEffect, useRef } from "react";

interface Layer {
  close: () => void;
}

const layers: Layer[] = [];

export const anyLayerOpen = () => layers.length > 0;

// Capture phase: runs before any other key handler in the page.
if (typeof window !== "undefined") {
  window.addEventListener(
    "keydown",
    (e) => {
      const top = layers[layers.length - 1];
      if (e.key !== "Escape" || e.isComposing || !top) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      top.close();
    },
    true,
  );
}

/** Register a layer while the component is mounted (or while `open`). */
export function useLayer(onClose: () => void, open = true): void {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const layer: Layer = { close: () => close.current() };
    layers.push(layer);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
    };
  }, [open]);
}

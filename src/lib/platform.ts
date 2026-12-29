// What the window looks like on this device: iPadOS draws its window buttons
// over the web view, so the toolbars need to know how much room they take.

import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./api";

/** iPadOS (its web view reports a Mac user agent, but a Mac has no touch points). */
export const isIPad = isTauri && navigator.maxTouchPoints > 0 && /iPad|iPhone|Macintosh/.test(navigator.userAgent);

/** Keep `--window-controls` (px) up to date; the toolbars pad by it. */
export function trackWindowControls(): () => void {
  if (!isIPad) return () => {};
  const root = document.documentElement;
  root.classList.add("ipad");
  let timer: number | undefined;
  const measure = () => {
    void invoke<number>("window_controls")
      .then((width) => root.style.setProperty("--window-controls", `${width}px`))
      .catch(() => {});
  };
  // The buttons come and go with full screen, a little after the resize.
  const soon = () => {
    window.clearTimeout(timer);
    measure();
    timer = window.setTimeout(measure, 600);
  };
  soon();
  window.addEventListener("resize", soon);
  window.addEventListener("focus", soon);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("resize", soon);
    window.removeEventListener("focus", soon);
  };
}

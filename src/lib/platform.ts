// What the window looks like on this device. iPadOS and macOS (with its title
// bar merged into ours) draw the window's buttons over the web view, so the
// bars at the top need to know how much room they take.

import { invoke } from "@tauri-apps/api/core";
import { isDesktop, isIPad, isMac } from "./runtime";

export { isIPad, isMac };

/** From the window's edge to just past the last button. The buttons' place is
 * set in tauri.conf.json (trafficLightPosition). */
const MAC_BUTTONS = 72;

async function controlsWidth(): Promise<number> {
  if (isIPad) return invoke<number>("window_controls");
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return (await getCurrentWindow().isFullscreen()) ? 0 : MAC_BUTTONS;
}

/** Keep `--window-controls` (px) up to date; the bars pad by it. */
export function trackWindowControls(): () => void {
  const root = document.documentElement;
  if (isIPad) root.classList.add("ipad");
  if (isMac) root.classList.add("mac");
  if (!isIPad && !isMac) return () => {};
  let timer: number | undefined;
  const measure = () => {
    void controlsWidth()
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

/** Spread on the bar at the top of a screen: dragging it moves the window, and
 * a double click does what it does on a title bar. Buttons in it still work. */
export const windowBar = isDesktop ? { "data-tauri-drag-region": "deep" } : {};

/** What the Window menu and Mission Control show; the title bar itself doesn't. */
export function setWindowTitle(title: string): void {
  document.title = title;
  if (!isDesktop) return;
  void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow().setTitle(title)).catch(() => {});
}

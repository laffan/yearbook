// The menu bar, built from lib/commands.ts and kept up to date with what can
// be done now. On the Mac through Tauri's menus; on iPad, which Tauri has no
// menus for, by src-tauri/src/ios_menu.rs.

import { invoke } from "@tauri-apps/api/core";
import type { CheckMenuItem, MenuItem, PredefinedMenuItemOptions } from "@tauri-apps/api/menu";
import { useStore } from "../store";
import {
  commandChecked,
  commandEnabled,
  commandHasState,
  commandShortcut,
  commandTitle,
  MENUS,
  runCommand,
  type CommandId,
  type Shortcut,
} from "./commands";
import { onEditorLayoutChange } from "./editorLayout";
import { onLayersChange } from "./layers";
import { isDesktop, isIPad, isMac } from "./runtime";

/** Call `update` soon after anything a menu item depends on has changed. */
function watch(update: () => void): () => void {
  let timer: number | undefined;
  const soon = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(update, 60);
  };
  const stop = [useStore.subscribe(soon), onLayersChange(soon), onEditorLayoutChange(soon)];
  window.addEventListener("focusin", soon);
  window.addEventListener("focusout", soon);
  update();
  return () => {
    window.clearTimeout(timer);
    stop.forEach((fn) => fn());
    window.removeEventListener("focusin", soon);
    window.removeEventListener("focusout", soon);
  };
}

export function installMenuBar(): () => void {
  const install = isIPad ? iPadMenu : isDesktop ? desktopMenu : null;
  if (!install) return () => {};
  let stopped = false;
  let stop = () => {};
  install()
    .then((fn) => (stopped ? fn() : (stop = fn)))
    .catch((e) => console.error("menu bar", e));
  return () => {
    stopped = true;
    stop();
  };
}

// ---- iPad -------------------------------------------------------------------

async function iPadMenu(): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<CommandId>("menu-command", (e) => runCommand(e.payload, "menu"));
  let sent = "";
  const stop = watch(() => {
    const menus = MENUS.map((m) => ({
      ...m,
      groups: m.groups.map((ids) =>
        ids.map((id) => ({
          id,
          title: commandTitle(id),
          enabled: commandEnabled(id),
          checked: commandChecked(id),
          ...commandShortcut(id),
        })),
      ),
    }));
    const now = JSON.stringify(menus);
    if (now === sent) return;
    sent = now;
    invoke("set_menu", { menus }).catch((e) => console.error("menu bar", e));
  });
  return () => {
    stop();
    unlisten();
  };
}

// ---- Mac (and other desktops) -----------------------------------------------

const KEYS: Record<string, string> = { up: "Up", down: "Down" };

const accelerator = (k: Shortcut) =>
  [k.ctrl && "Ctrl", k.alt && "Alt", k.shift && "Shift", "CmdOrCtrl", KEYS[k.key] ?? k.key.toUpperCase()].filter(Boolean).join("+");

async function desktopMenu(): Promise<() => void> {
  const api = await import("@tauri-apps/api/menu");
  const shown = new Map<CommandId, { title: string; enabled: boolean; checked?: boolean }>();
  const items = new Map<CommandId, MenuItem | CheckMenuItem>();

  const separator = () => native("Separator");
  const native = (item: PredefinedMenuItemOptions["item"], text?: string) => api.PredefinedMenuItem.new({ item, text });

  async function command(id: CommandId) {
    const title = commandTitle(id);
    const enabled = commandEnabled(id);
    const key = commandShortcut(id);
    const options = {
      id,
      text: title,
      enabled,
      accelerator: key && accelerator(key),
      action: () => {
        // Choosing an item with a tick flips the tick by itself.
        const state = shown.get(id);
        if (state) state.checked = undefined;
        runCommand(id, "menu");
        update();
      },
    };
    const checked = commandChecked(id);
    const item = commandHasState(id) ? await api.CheckMenuItem.new({ ...options, checked }) : await api.MenuItem.new(options);
    items.set(id, item);
    shown.set(id, { title, enabled, checked });
    return item;
  }

  async function groups(lists: CommandId[][]) {
    const out = [];
    for (const [i, ids] of lists.entries()) {
      if (i > 0) out.push(await separator());
      for (const id of ids) out.push(await command(id));
    }
    return out;
  }

  const submenus = [];
  if (isMac) {
    submenus.push(
      await api.Submenu.new({
        text: "Yearbook",
        items: [
          await native({ About: null }, "About Yearbook"),
          await separator(),
          await native("Services"),
          await separator(),
          await native("Hide", "Hide Yearbook"),
          await native("HideOthers"),
          await native("ShowAll"),
          await separator(),
          await native("Quit", "Quit Yearbook"),
        ],
      }),
    );
  }
  for (const m of MENUS) {
    const list = await groups(m.groups);
    if (m.id === "file" && isMac) list.push(await native("CloseWindow", "Close Window"));
    if (m.id === "edit") {
      // Undo and Redo, then the clipboard, then the rest.
      list.splice(3, 0, await native("Cut"), await native("Copy"), await native("Paste"), await native("SelectAll"), await separator());
    }
    if (m.id === "view" && isMac) list.push(await separator(), await native("Fullscreen"));
    submenus.push(await api.Submenu.new({ text: m.title, items: list }));
  }
  if (isMac) {
    const windows = await api.Submenu.new({
      text: "Window",
      items: [await native("Minimize"), await native("Maximize", "Zoom"), await separator(), await native("BringAllToFront")],
    });
    // AppKit adds a search field to this one.
    const help = await api.Submenu.new({ text: "Help", items: [] });
    submenus.push(windows, help);
    await (await api.Menu.new({ items: submenus })).setAsAppMenu();
    await windows.setAsWindowsMenuForNSApp();
    await help.setAsHelpMenuForNSApp();
  } else {
    await (await api.Menu.new({ items: submenus })).setAsAppMenu();
  }

  function update() {
    for (const [id, item] of items) {
      const was = shown.get(id)!;
      const now = { title: commandTitle(id), enabled: commandEnabled(id), checked: commandChecked(id) };
      if (now.title !== was.title) void item.setText(now.title);
      if (now.enabled !== was.enabled) void item.setEnabled(now.enabled);
      if (now.checked !== was.checked && "setChecked" in item) void item.setChecked(now.checked);
      shown.set(id, now);
    }
  }
  return watch(update);
}

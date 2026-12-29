// Every command of the app, once: the menu bar (Mac and iPad), the keyboard
// shortcuts and the toolbars all run these.

import { currentSpread, useStore } from "../store";
import {
  addText,
  autofillSpread,
  canMoveOrDelete,
  deleteFrame,
  deleteSpread,
  duplicateFrame,
  duplicateSpread,
  importPhotos,
  moveSpread,
  selectedFrame,
  setText,
  stepSpread,
  stepTextSize,
} from "./actions";
import { editorLayout } from "./editorLayout";
import { pageBlocked } from "./layers";
import { isApple, isIPad } from "./runtime";
import type { TextAlign } from "./types";

type State = ReturnType<typeof useStore.getState>;

export interface Shortcut {
  /** A character, or `up` / `down`. ⌘ (Ctrl elsewhere) is implied. */
  key: string;
  shift?: boolean;
  alt?: boolean;
  ctrl?: boolean;
}

export interface Command {
  title: string | ((s: State) => string);
  shortcut?: Shortcut;
  /** Whether it can be used now, apart from open dialogs. */
  enabled?: (s: State) => boolean;
  checked?: (s: State) => boolean;
  run: (s: State) => void;
  /** Also works while typing in a field. */
  inField?: boolean;
  /** Holding the keys down repeats it. */
  repeats?: boolean;
}

/** The text field with the insertion point, if any. */
export function activeField(): HTMLInputElement | HTMLTextAreaElement | null {
  const el = document.activeElement;
  if (el instanceof HTMLTextAreaElement) return el;
  if (el instanceof HTMLInputElement && !/^(range|color|checkbox|radio|button)$/.test(el.type)) return el;
  return null;
}

const inBook = (s: State) => s.view.name === "editor" && !!currentSpread(s);
const frame = (s: State) => (inBook(s) ? selectedFrame(s) : null);
const text = (s: State) => frame(s)?.text ?? null;
const arrange = (to: "front" | "forward" | "backward" | "back") => (s: State) =>
  void s.apply([{ op: "arrangeFrame", frameId: s.selectedFrameId!, to }]);
const align = (value: TextAlign): Partial<Command> & Pick<Command, "enabled" | "checked" | "run"> => ({
  enabled: (s) => !!text(s),
  checked: (s) => text(s)?.align === value,
  run: () => setText({ align: value }),
});

const define = <K extends string>(c: Record<K, Command>) => c;

export const COMMANDS = define({
  // File
  newBook: { title: "New Book…", shortcut: { key: "n" }, run: (s) => s.openDialog("newBook") },
  newAlbum: { title: "New Album…", enabled: (s) => s.view.name === "home", run: (s) => s.openDialog("newAlbum") },
  addPhotos: { title: "Add Photos from Library…", enabled: inBook, run: (s) => s.openDialog("addPhotos") },
  importPhotos: {
    title: isIPad ? "Import from Photos…" : "Import Photos…",
    shortcut: { key: "i", shift: true },
    enabled: (s) => s.view.name !== "home",
    run: () => void importPhotos(),
  },
  importFolder: { title: "Import Folder…", enabled: (s) => s.view.name !== "home", run: () => void importPhotos(true) },
  export: { title: "Export…", shortcut: { key: "e", shift: true }, enabled: inBook, run: (s) => s.openDialog("export") },
  close: {
    title: (s) => (s.view.name === "album" ? "Close Album" : "Close Book"),
    enabled: (s) => s.view.name !== "home",
    run: (s) => s.go({ name: "home" }),
  },

  // Edit
  undo: {
    title: "Undo",
    shortcut: { key: "z" },
    enabled: (s) => !!activeField() || (inBook(s) && s.canUndo),
    run: (s) => (activeField() ? document.execCommand("undo") : void s.undo()),
    repeats: true,
  },
  redo: {
    title: "Redo",
    shortcut: { key: "z", shift: true },
    enabled: (s) => !!activeField() || (inBook(s) && s.canRedo),
    run: (s) => (activeField() ? document.execCommand("redo") : void s.redo()),
    repeats: true,
  },
  duplicate: { title: "Duplicate", shortcut: { key: "d" }, enabled: (s) => !!frame(s), run: (s) => void duplicateFrame(s.selectedFrameId!) },
  delete: { title: "Delete", enabled: (s) => !!frame(s), run: (s) => deleteFrame(s.selectedFrameId!) },

  // Format
  editText: { title: "Edit Text", enabled: (s) => !!text(s) && !s.editingTextId, run: (s) => s.setEditingText(s.selectedFrameId) },
  bold: {
    title: "Bold",
    shortcut: { key: "b" },
    enabled: (s) => !!text(s),
    checked: (s) => !!text(s)?.bold,
    run: (s) => setText({ bold: !text(s)?.bold }),
    inField: true,
  },
  italic: {
    title: "Italic",
    shortcut: { key: "i" },
    enabled: (s) => !!text(s),
    checked: (s) => !!text(s)?.italic,
    run: (s) => setText({ italic: !text(s)?.italic }),
    inField: true,
  },
  bigger: { title: "Bigger", enabled: (s) => !!text(s), run: (s) => stepTextSize(text(s)!, 1), repeats: true },
  smaller: { title: "Smaller", enabled: (s) => !!text(s), run: (s) => stepTextSize(text(s)!, -1), repeats: true },
  alignLeft: { title: "Align Left", ...align("left") },
  alignCenter: { title: "Centre", ...align("center") },
  alignRight: { title: "Align Right", ...align("right") },

  // View
  togglePhotos: {
    title: () => (editorLayout().panels.left ? "Hide Photos" : "Show Photos"),
    shortcut: { key: "s", ctrl: true },
    enabled: inBook,
    run: () => editorLayout().togglePanel("left"),
  },
  toggleSpreads: {
    title: () => (editorLayout().panels.right ? "Hide Spreads" : "Show Spreads"),
    enabled: inBook,
    run: () => editorLayout().togglePanel("right"),
  },
  guides: {
    title: (s) => (s.showGuides ? "Hide Guides" : "Show Guides"),
    shortcut: { key: ";" },
    enabled: inBook,
    run: (s) => s.setShowGuides(!s.showGuides),
  },
  zoomIn: { title: "Zoom In", shortcut: { key: "=" }, enabled: inBook, run: (s) => s.setZoom(s.zoom * 1.25), repeats: true },
  zoomOut: { title: "Zoom Out", shortcut: { key: "-" }, enabled: inBook, run: (s) => s.setZoom(s.zoom / 1.25), repeats: true },
  zoomFit: { title: "Zoom to Fit", shortcut: { key: "0" }, enabled: inBook, run: (s) => s.setZoom(1) },

  // Arrange
  front: { title: "Bring to Front", shortcut: { key: "f", shift: true }, enabled: (s) => !!frame(s), run: arrange("front") },
  forward: { title: "Bring Forward", shortcut: { key: "f", shift: true, alt: true }, enabled: (s) => !!frame(s), run: arrange("forward") },
  backward: { title: "Send Backward", shortcut: { key: "b", shift: true, alt: true }, enabled: (s) => !!frame(s), run: arrange("backward") },
  back: { title: "Send to Back", shortcut: { key: "b", shift: true }, enabled: (s) => !!frame(s), run: arrange("back") },
  crop: {
    title: (s) => (s.maskFrameId ? "Finish Cropping" : "Crop Photo"),
    enabled: (s) => !!frame(s)?.photoId,
    run: (s) => s.enterMask(s.maskFrameId ? null : s.selectedFrameId),
  },
  removePhoto: {
    title: "Remove Photo from Frame",
    enabled: (s) => !!frame(s)?.photoId,
    run: (s) => void s.apply([{ op: "clearFrame", frameId: s.selectedFrameId! }]),
  },

  // Spread
  addSpread: { title: "Add Spread…", shortcut: { key: "n", shift: true }, enabled: inBook, run: (s) => s.openDialog("addSpread") },
  duplicateSpread: {
    title: "Duplicate Spread",
    enabled: (s) => inBook(s) && s.project?.cover?.id !== s.spreadId,
    run: (s) => void duplicateSpread(s.spreadId!),
  },
  deleteSpread: { title: "Delete Spread", enabled: (s) => inBook(s) && canMoveOrDelete(s.spreadId, s), run: (s) => void deleteSpread(s.spreadId!) },
  spreadEarlier: {
    title: "Move Spread Earlier",
    shortcut: { key: "up", alt: true },
    enabled: (s) => inBook(s) && canMoveOrDelete(s.spreadId, s),
    run: (s) => moveSpread(s.spreadId!, -1),
  },
  spreadLater: {
    title: "Move Spread Later",
    shortcut: { key: "down", alt: true },
    enabled: (s) => inBook(s) && canMoveOrDelete(s.spreadId, s),
    run: (s) => moveSpread(s.spreadId!, 1),
  },
  previousSpread: { title: "Previous Spread", enabled: inBook, run: () => void stepSpread(-1) },
  nextSpread: { title: "Next Spread", enabled: inBook, run: () => void stepSpread(1) },
  layout: { title: "Change Layout…", shortcut: { key: "l", shift: true }, enabled: inBook, run: (s) => s.openDialog("layout") },
  autofill: { title: "Autofill", enabled: inBook, run: () => void autofillSpread() },
  addText: { title: "Add Text Box", enabled: inBook, run: () => void addText() },
  arrangeSpreads: { title: "Arrange Spreads…", enabled: inBook, run: (s) => s.openDialog("arrange") },
});

export type CommandId = keyof typeof COMMANDS;

const commands: Record<CommandId, Command> = COMMANDS;

/** The menu bar, in groups between separators. Undo and Redo come first in
 * Edit: the iPad's menu bar replaces the system's with that group. */
export const MENUS: { id: string; title: string; groups: CommandId[][] }[] = [
  {
    id: "file",
    title: "File",
    groups: [
      ["newBook", "newAlbum"],
      // iPadOS has no folder picker in Tauri's dialog plugin.
      ["addPhotos", "importPhotos", ...(isIPad ? [] : ["importFolder" as const])],
      ["export"],
      ["close"],
    ],
  },
  { id: "edit", title: "Edit", groups: [["undo", "redo"], ["duplicate", "delete"]] },
  {
    id: "format",
    title: "Format",
    groups: [["editText"], ["bold", "italic"], ["bigger", "smaller"], ["alignLeft", "alignCenter", "alignRight"]],
  },
  { id: "view", title: "View", groups: [["togglePhotos", "toggleSpreads"], ["guides"], ["zoomIn", "zoomOut", "zoomFit"]] },
  { id: "arrange", title: "Arrange", groups: [["front", "forward", "backward", "back"], ["crop", "removePhoto"]] },
  {
    id: "spread",
    title: "Spread",
    groups: [
      ["addSpread", "duplicateSpread", "deleteSpread"],
      ["spreadEarlier", "spreadLater", "arrangeSpreads"],
      ["previousSpread", "nextSpread"],
      ["layout", "autofill", "addText"],
    ],
  },
];

export const commandTitle = (id: CommandId, s = useStore.getState()) => {
  const { title } = commands[id];
  return typeof title === "string" ? title : title(s);
};

/** Whether there is something for it to act on. For buttons on the page. */
export function commandAvailable(id: CommandId, s = useStore.getState()): boolean {
  return !s.busy && (commands[id].enabled?.(s) ?? true);
}

/** Whether it can run now. For the menu bar and the keyboard, which can be
 * reached while a dialog covers the page. */
export function commandEnabled(id: CommandId, s = useStore.getState()): boolean {
  // In a dialog, only the field being typed in can be undone.
  if (pageBlocked() && !((id === "undo" || id === "redo") && activeField())) return false;
  return commandAvailable(id, s);
}

export const commandChecked = (id: CommandId, s = useStore.getState()): boolean => commands[id].checked?.(s) ?? false;
export const commandHasState = (id: CommandId): boolean => !!commands[id].checked;
export const commandShortcut = (id: CommandId): Shortcut | undefined => commands[id].shortcut;

let last: { id: CommandId; via: string; at: number } | null = null;

/**
 * Run a command. One press of a shortcut can arrive twice, from the page and
 * from the menu bar; only the first counts.
 */
export function runCommand(id: CommandId, via: "key" | "menu" | "button" = "button"): void {
  const now = performance.now();
  if (last && last.id === id && last.via !== via && via !== "button" && last.via !== "button" && now - last.at < 300) return;
  last = { id, via, at: now };
  if (via === "button" ? commandAvailable(id) : commandEnabled(id)) commands[id].run(useStore.getState());
}

// ---- keyboard ---------------------------------------------------------------

const KEY_CODES: Record<string, string> = { "=": "Equal", "-": "Minus", ";": "Semicolon", "0": "Digit0", up: "ArrowUp", down: "ArrowDown" };

function matches(e: KeyboardEvent, k: Shortcut): boolean {
  const [main, other] = isApple ? [e.metaKey, e.ctrlKey] : [e.ctrlKey, e.metaKey];
  if (!main || other !== !!k.ctrl) return false;
  // "+" is a shifted key on many keyboards.
  if (e.altKey !== !!k.alt || (e.shiftKey !== !!k.shift && k.key !== "=")) return false;
  // Option changes the character, so go by the key's place instead.
  if (k.alt || k.key.length > 1) return e.code === (KEY_CODES[k.key] ?? `Key${k.key.toUpperCase()}`);
  return e.key.toLowerCase() === k.key || (k.key === "=" && e.key === "+");
}

/** Shortcuts for the whole app. Keys without ⌘ are in Editor.tsx. */
export function listenForShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || !(e.metaKey || e.ctrlKey)) return;
    let id = (Object.keys(commands) as CommandId[]).find((c) => commands[c].shortcut && matches(e, commands[c].shortcut!));
    if (!id && matches(e, { key: "y" })) id = "redo";
    if (!id) return;
    const c = commands[id];
    // Fields have their own undo; the rest would act on the page unseen.
    if (activeField() && !c.inField) return;
    if (!c.inField || commandEnabled(id)) e.preventDefault();
    if (e.repeat && !c.repeats) return;
    runCommand(id, "key");
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}

const SYMBOLS: Record<string, string> = { up: "↑", down: "↓", "=": "+", "-": "−" };

/** How a shortcut is written on this keyboard, such as "⇧⌘E" or "Ctrl+Shift+E". */
export function shortcutLabel(id: CommandId): string {
  const k = commands[id].shortcut;
  if (!k) return "";
  const key = SYMBOLS[k.key] ?? k.key.toUpperCase();
  if (isApple) return `${k.ctrl ? "⌃" : ""}${k.alt ? "⌥" : ""}${k.shift ? "⇧" : ""}⌘${key}`;
  return ["Ctrl", k.alt && "Alt", k.shift && "Shift", key].filter(Boolean).join("+");
}

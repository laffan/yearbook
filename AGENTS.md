# Working with Yearbook as an AI agent

Yearbook is a photo-book layout app (Tauri desktop app for macOS/iPad, plus a
CLI). Agents can lay out books through the **MCP server** built into the
`yearbook` CLI, or by calling the JSON API directly. Both operate on the same
data directory as the desktop app, so a person can watch the layout change in
the app while an agent works (the editor reloads within ~1.5 s and shows
"Updated from another app").

## Connecting

Build the CLI once:

```bash
cargo build --release -p yearbook-cli
```

MCP client configuration (Claude Code `.mcp.json`, Claude Desktop, etc.):

```json
{
  "mcpServers": {
    "yearbook": {
      "command": "/path/to/yearbook/target/release/yearbook",
      "args": ["mcp"]
    }
  }
}
```

Use `["--data-dir", "/some/dir", "mcp"]` (or `YEARBOOK_DATA_DIR`) to work on a
library other than the app's default
(`~/Library/Application Support/com.laffan.yearbook` on macOS,
`~/.local/share/com.laffan.yearbook` on Linux).

## Coordinate system

* Units are PostScript points: 72 pt = 1 inch.
* Origin is the top-left trim corner of the spread's **left** page; y grows
  downward. A spread is `2 × page width` wide.
* Spread 0 prints only its right half (page 1); the last spread prints only
  its left half (the last page). Every other spread is two facing pages
  (`2i`, `2i+1`). This matches how Blurb and folded signatures number pages.
* Bleed extends beyond the trim on the top, bottom and outside edges. A
  full-bleed photo frame on a right page is `x = W, y = -bleed,
  w = W + bleed, h = H + 2·bleed`.
* The cover (if any) is a separate spread laid out `[flap] back | spine |
  front [flap]`; `get_print_info` returns its geometry.
* MCP geometry tools accept `units` (`pt`, `in`, `mm`, `fraction`) and
  `relative_to` (`spread`, `left`, `right`, `back`, `front`, `spine`), e.g.
  `x: 0.1, y: 0.1, w: 0.8, h: 0.5, units: "fraction", relative_to: "right"`.

## Frames, text and crops

A frame ("template space") holds at most one photo, or — when it has a
`text` field — is a text box. Text uses the bundled fonts (`list_fonts`:
`lato`, `libre-baskerville`, `playfair-display`, `caveat`, `courier-prime`),
wraps at the box width and is not clipped to its height; the editor and the
PDF break lines identically. Templates only replace photo frames; text boxes
stay where they are.

A photo frame holds at most one photo. The photo is scaled to
**cover** the frame at `zoom = 1`; `zoom > 1` enlarges it. `offset_x` /
`offset_y` move the image centre by a fraction of the frame width/height
(positive = right/down). `image_rotation` rotates the photo inside the frame;
`rotation` rotates the frame itself.

## Suggested workflow

1. `list_projects` → `get_project` (page size, spreads, frame ids).
2. `list_photos` (tray, with orientation and whether each photo is placed) and
   `view_photos` to actually look at them before choosing.
3. Build spreads: `add_spread` with `left_template` / `right_template` (or
   `spread_template`) and `photo_ids` in reading order, or `apply_template`
   on an existing spread. `list_templates` gives slot aspect ratios — match
   landscape photos to wide slots.
4. `render_spread` and look at the PNG (frames are numbered) before moving
   on; refine with `update_frame`.
5. `get_print_info` lists issues (e.g. Blurb page-count limits).
   `export_pdf` writes the PDFs and reports low-resolution photos.

Prefer a few deliberate operations over many tiny ones — each operation is an
undo step in the app.

## Raw operations

`apply_ops` (MCP) and the API method `project.apply` take a list of ops,
applied atomically. Field names are camelCase:

| op | fields |
| --- | --- |
| `addSpread` | `index?`, `after?`, `spreadTemplate?`, `leftTemplate?`, `rightTemplate?`, `photoIds?` |
| `duplicateSpread` / `deleteSpread` | `spreadId` |
| `moveSpread` | `spreadId`, `index` |
| `applyTemplate` | `spreadId`, `side` (`left`/`right`/`spread`/`back`/`front`), `templateId`, `photoIds?` |
| `addFrame` | `spreadId`, `x`, `y`, `w`, `h`, `rotation?`, `photoId?` |
| `updateFrame` | `frameId`, `x?`, `y?`, `w?`, `h?`, `rotation?`, `crop?` (`{zoom, x, y, rotation}`) |
| `placePhoto` | `frameId`, `photoId` |
| `addText` | `spreadId`, `x`, `y`, `w`, `h`, `text`, `rotation?`, `font?`, `bold?`, `italic?`, `size?` (pt), `color?`, `align?` (`left`/`center`/`right`), `lineHeight?` |
| `updateText` | `frameId` plus any of `text`, `font`, `bold`, `italic`, `size`, `color`, `align`, `lineHeight` |
| `movePage` | `from`, `to` (1-based page numbers; pages in between shift and swap sides, full-bleed photos re-bleed on the new outside edge) |
| `swapPhotos` | `a`, `b` (frame ids) |
| `clearFrame` / `deleteFrame` / `duplicateFrame` | `frameId` |
| `arrangeFrame` | `frameId`, `to` (`front`/`back`/`forward`/`backward`) |
| `setBackground` | `spreadId`, `color?` (`#rrggbb`), `side?` (`left`/`right` for one page) |
| `addPhotos` / `removePhotos` | `photoIds` (project tray) |
| `autoFill` | `spreadIds?`, `photoIds?` |
| `rename` | `name` |
| `setExport` | `diy?`, `blurb?` (full settings objects) |
| `setBlurbOptions` | `cover?`, `paper?` |
| `setBleed` (DIY only), `setLayoutPrefs` (`margin`, `gap`), `setCover` (DIY, `enabled`) | |

App-wide settings live in `settings.json` (API `settings.get` / `settings.set`):
`layout.margin` and `layout.gap` are the default template edge margin and gap
between photos (points) for new books.

## CLI

```bash
yearbook call project.list
yearbook call project.apply '{"projectId":"pr_x","ops":[{"op":"autoFill"}]}'
yearbook import ~/Pictures/trip --album "Trip"
yearbook preview pr_x 3 spread.png
yearbook export pr_x --target diy --out ~/Desktop/book
```

## For agents changing this repository

* Rust core: `crates/yearbook-core` (model, ops, templates, Blurb specs, PDF,
  preview, API). Run `cargo test -p yearbook-core`.
* CLI / MCP / HTTP server: `crates/yearbook-cli`.
* Tauri shell: `src-tauri`. UI: `src/` (React + TypeScript, `npm run
  typecheck`). Geometry maths is mirrored in `src/lib/geometry.ts` and
  `crates/yearbook-core/src/placement.rs` — change both together.
* A new command goes in `src/lib/commands.ts`, once: the menu bar (Mac and
  iPad), the keyboard and the toolbars all run it from there. What it does to
  the book goes in `src/lib/actions.ts`. The iPad's menu bar is built by
  `src-tauri/src/ios_menu.rs`, the Mac's by `src/lib/menuBar.ts`.
* The row above the page never changes height: give `ToolRow` a list of tools,
  each with a form for its More menu. Dialogs of the editor open through
  `openDialog` in the store.
* In the UI, don't ask before anything Undo can restore: do it and call
  `toastUndo`. Ask before the rest with `confirmAction` (never
  `window.confirm`, which Tauri makes async and so always truthy). Import
  through `runImport`, and size bars with the `--safe-*` CSS variables.
* Anything that opens over the page uses `Modal`, `Popover` or `PopoverButton`
  (`components/ui.tsx`), or calls `useLayer` with a `ref` to an element that has
  `data-layer` and `tabIndex={-1}`. That is what makes Escape close it, keeps
  Tab inside, puts focus back afterwards, and keeps editor shortcuts from acting
  on the page behind it.
* Everything pressed is a real `button`, or has a role, a name and a key. Show
  failures with `explain` (`lib/errors.ts`), which leaves out paths. In the
  interface a project is a "book".
* Two fingers and trackpad pinches are handled in `lib/canvasZoom.ts`; gestures
  of one finger start only from primary pointers.
* Drags of list items go through `beginDrag` and `dragSurface` (`lib/drag.ts`),
  so that a swipe scrolls and touch and hold picks up. iPad-only sizes are CSS
  under `.ipad`. For coloured text use `--accent-text`, not `--accent`.
* `export.pdf` takes `outDir` (the PDFs go straight in it) or `booksDir` (each
  book gets a folder of its own in it; used on iPad).
* Blurb dimensions live in `crates/yearbook-core/src/blurb.rs` and
  `blurb_spines.rs`; see `docs/blurb-specs.md` for where they came from.

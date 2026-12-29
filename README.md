# Yearbook

A photo-book layout app for macOS and iPad, built with Tauri 2, Rust and
React. The editor follows the Mixbook pattern — photos on the left, the spread
in the middle, a spread navigator on the right — and exports print-ready PDFs
for two destinations:

* **Blurb** (PDF to Book): interior and cover PDFs sized from Blurb's own
  specification calculator for every book size, cover type and paper.
* **Print it yourself**: imposed, folded signatures (or single pages) with
  crop, bleed and fold marks, a configurable booklet size and resolution.

AI agents can lay out books through an MCP server and a JSON API that share
the app's data, so changes show up live in the editor. See
[AGENTS.md](AGENTS.md).

## Features

* **Projects and albums.** Photos are copied into the app's library
  (thumbnails and previews are generated, EXIF orientation is applied, HEIC is
  converted on macOS and iPadOS). Albums group photos; a project's photo tray can pull in
  whole albums or individual photos.
* **New project dialog.** Choose Blurb (size, cover, paper; page limits shown)
  or DIY (any trim size, presets, bleed, optional wrap cover), and pre-select
  an album.
* **Editor.**
  * Photo column with sorting by file name, file creation date, file
    modification date, date taken or import date (date sorts are broken up
    by year and month headings), and All / Unused / Used filters. Photos
    placed in the book are greyed out and get their full opacity back when
    removed from the pages.
  * Resizable photo column and spread navigator (drag the borders;
    double-click to reset). The buttons at either end of the top bar hide
    and show them. Widths and visibility are remembered separately for wide
    and for portrait or narrow windows.
  * **Select** in the photo column removes several photos at once.
  * Drag photos (mouse or touch) onto a template space, or onto empty paper to
    create a new frame.
  * Template spaces and text boxes can be moved, resized and rotated, with
    or without a photo. While dragging, items snap gently to page edges,
    centres, margins, the gutter and other items, and the line they snap to
    shows briefly as a dashed guide.
  * Text boxes with five bundled open-licence fonts, bold/italic, size,
    colour, alignment and line spacing. Double-click to edit in place;
    the corner handle scales the text, side handles change the wrap width. The
    fonts are embedded in the PDFs and lines break exactly as on screen.
  * Double-click a frame to open its **mask**: pan the photo, zoom, rotate it
    (fine and 90° steps) and drag the mask boundaries while the photo stays
    put.
  * Layout templates for single pages and whole spreads; changing a layout
    carries the existing photos over. The layout dialog sets the edge margin
    and gap between photos, which are remembered as your default. Background colours, autofill, low-
    resolution warnings, safe-area and trim guides, undo/redo.
  * Spread navigator: jump to a spread, add (with a template), duplicate,
    delete, and drag to reorder. The grid button opens a full-screen view
    where spreads are dragged by their edge and single pages by the page
    itself. By touch, swipe to scroll and hold to pick up.
  * Backgrounds per spread or per page. Page numbering follows real books: page 1 is
    a right-hand page and the last page is a left-hand page.
* **Output** (upper right): Blurb cover/paper choice with live cover and spine
  dimensions and page-count checks; DIY imposition, sheets per signature,
  paper size, crop/bleed/fold marks, sheet labels, bleed, resolution
  (default 300 dpi) and duplex flip. On iPad the PDFs are saved in the Files
  app under On My iPad › Yearbook, in a folder per book, and can be shared
  from the Output panel.

## Repository layout

| Path | What |
| --- | --- |
| `crates/yearbook-core` | Document model, storage, editing ops, templates, Blurb specs, PDF export, raster previews, JSON API |
| `crates/yearbook-cli` | `yearbook` binary: MCP server, local HTTP API, import/export/preview commands |
| `src-tauri` | Tauri 2 shell (desktop + iOS entry point) |
| `src` | React + TypeScript UI |
| `docs/blurb-specs.md` | Where the Blurb numbers come from |

## Development

Prerequisites: Rust (stable), Node 20+, and on macOS the Xcode command line
tools. iPad builds need full Xcode.

```bash
npm install
npm run tauri dev
```

Run the UI in a normal browser (handy for quick iteration and automated
tests) — start the API server, then Vite:

```bash
npm run api
```

```bash
npm run dev
```

and open http://localhost:1420. In the browser, photo import uses file
upload instead of native dialogs.

Tests and checks:

```bash
cargo test -p yearbook-core
```

```bash
npm run typecheck
```

A GitHub Actions workflow (core tests, UI build, unsigned macOS app build) is
in `docs/ci-workflow.yml`; copy it to `.github/workflows/ci.yml` to enable it.

Release build of the macOS app:

```bash
npm run tauri build
```

### iPad

The Rust core and UI are written to run on iOS (pointer events with touch
support, `mobile_entry_point`, no desktop-only dependencies in the core). The
Xcode project is generated on a Mac:

```bash
npm run tauri ios init
```

```bash
npm run tauri ios dev
```

iPadOS settings that are not in the web UI live in `src-tauri/Info.ios.plist`
(merged into the generated Xcode project's Info.plist) and
`src-tauri/src/ios.rs`. The plist declares tao's scene delegate, without which
trackpad scrolling is rotated by 90° in landscape. It is read at launch, so
rebuild and reinstall after changing it; hot reload is not enough.

To check on an iPad with a trackpad, in both landscape orientations and in
portrait: two-finger scrolling in the photo column, the spread navigator and
the home screen moves the way the fingers move, also after rotating and after
relaunching; no status bar shows; and in a windowed app (iPadOS 26) the
toolbars start to the right of the window buttons.

Also check what a browser cannot show: exporting puts a folder with the book's
name in Files › On My iPad › Yearbook; Share… opens the share sheet next to the
button; and in the photo column, the spread navigator and the arrange view, a
swipe scrolls while touch and hold picks an item up.

## Data

The library lives in the app data directory
(`~/Library/Application Support/com.laffan.yearbook` on macOS): `library.json`,
`projects/*.json`, and `photos/`, `thumbs/`, `previews/` image folders. Files
are written atomically under an advisory lock so the app, the CLI and the MCP
server can work at the same time.

## Status and known gaps

* Blurb PDFs are tagged PDF/X-3:2002 with an sRGB output intent but have not
  yet been through Blurb's upload preflight. Layflat papers are not supported.
* Text is set without kerning or ligatures (so the editor and the PDF
  agree exactly) and supports the five bundled font families.
* When a single page is moved, a photo that crossed the gutter goes with the
  page holding its centre and is fitted to that page.
* DIY signatures are saddle-nested per signature; creep compensation is not
  implemented.
* HEIC import requires macOS (`sips`) or iPadOS (ImageIO).
* On iPadOS there is no folder import, and of several photos picked at once
  that share a file name only one arrives (a limit of Tauri's dialog plugin;
  the app says so when it happens).

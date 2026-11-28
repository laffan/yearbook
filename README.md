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
  converted on macOS). Albums group photos; a project's photo tray can pull in
  whole albums or individual photos.
* **New project dialog.** Choose Blurb (size, cover, paper; page limits shown)
  or DIY (any trim size, presets, bleed, optional wrap cover), and pre-select
  an album.
* **Editor.**
  * Photo column with sorting by file name, file creation date, file
    modification date, date taken or import date, and All / Unused / Used
    filters. Photos placed in the book are greyed out and get their full
    opacity back when removed from the pages.
  * Drag photos (mouse or touch) onto a template space, or onto empty paper to
    create a new frame.
  * Template spaces can be moved, resized (with snapping to page edges,
    margins, the gutter and other frames) and rotated, with or without a
    photo.
  * Double-click a frame to open its **mask**: pan the photo, zoom, rotate it
    (fine and 90° steps) and drag the mask boundaries while the photo stays
    put.
  * Layout templates for single pages and whole spreads; changing a layout
    carries the existing photos over. Background colours, autofill, low-
    resolution warnings, safe-area and trim guides, undo/redo.
  * Spread navigator: jump to a spread, add (with a template), duplicate,
    delete, and drag to reorder. Page numbering follows real books: page 1 is
    a right-hand page and the last page is a left-hand page.
* **Output** (upper right): Blurb cover/paper choice with live cover and spine
  dimensions and page-count checks; DIY imposition, sheets per signature,
  paper size, crop/bleed/fold marks, sheet labels, bleed, resolution
  (default 300 dpi) and duplex flip.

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

The iOS build has not been run yet; expect to adjust file import (the system
photo picker) and signing settings.

## Data

The library lives in the app data directory
(`~/Library/Application Support/com.laffan.yearbook` on macOS): `library.json`,
`projects/*.json`, and `photos/`, `thumbs/`, `previews/` image folders. Files
are written atomically under an advisory lock so the app, the CLI and the MCP
server can work at the same time.

## Status and known gaps

* Blurb PDFs are tagged PDF/X-3:2002 with an sRGB output intent but have not
  yet been through Blurb's upload preflight. Layflat papers are not supported.
* No text frames yet (captions, titles).
* DIY signatures are saddle-nested per signature; creep compensation is not
  implemented.
* HEIC import requires macOS (`sips`).

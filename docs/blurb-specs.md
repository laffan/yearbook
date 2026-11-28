# Blurb specifications used by Yearbook

All numbers come from Blurb's public **PDF to Book specification calculator**
(`https://www.blurb.com/make/pdf_to_book/booksize_calculator`), queried in
November 2026 for every book size, cover type and paper, and from Blurb's
[book dimensions page](https://www.blurb.com/book-dimensions). They are encoded
in `crates/yearbook-core/src/blurb.rs` and `blurb_spines.rs`, and spot-checked
by unit tests against values the calculator returned.

## Interior pages

* One PDF page per book page; page 1 is a right-hand page; even page count.
* PDF page = trim + 0.125 in bleed on the **top, bottom and outside** edge
  (no bleed on the gutter). Example: Small Square trim 6.75 × 6.625 in →
  PDF 6.875 × 6.875 in.
* Safe area: 0.25 in from trim on outside edges, 0.625 in from the gutter.
* Yearbook writes `TrimBox`/`BleedBox`, PDF 1.3, `GTS_PDFXVersion =
  PDF/X-3:2002`, an sRGB output intent and ICC-tagged images. **Not yet
  verified with Blurb's upload preflight** — please upload a test book before
  relying on it.

| Product (Blurb id) | Trim (in) | Covers | Pages |
| --- | --- | --- | --- |
| Mini Square 5×5 (`mini_square`) | 5 × 5 | softcover | 20–140 (160 is rejected; 142–158 untested) |
| Small Square 7×7 (`small_square`) | 6.75 × 6.625 | soft, dust jacket, ImageWrap | 20–440 (paper dependent) |
| Standard Portrait 8×10 (`standard_portrait_true8x10`) | 8 × 10 | soft, dust jacket, ImageWrap | 20–440 |
| Standard Landscape 10×8 (`standard_landscape`) | 9.5 × 8 | soft, dust jacket, ImageWrap | 20–440 |
| Large Landscape 13×11 (`large_format_landscape`) | 12.5 × 10.625 | dust jacket, ImageWrap | 20–440 |
| Large Square 12×12 (`large_square`) | 11.75 × 11.75 | dust jacket, ImageWrap | 20–440 |
| Trade 5×8, 6×9 (`ingram5x8`, `ingram6x9`) | 5 × 8, 6 × 9 | soft, dust jacket, ImageWrap | 24–480 |
| Trade 8×10 (`ingram8x10`) | 8 × 10 | soft, ImageWrap | 24–480 |
| Premium Magazine (`premium_magazine`) | 8.5 × 11 | softcover | 20–240 |

Paper limits: Standard 440 pages; Premium and Mohawk ("pro") papers 240.
Layflat papers are not supported yet (the calculator returned no dimensions
for them).

## Covers

* **Softcover**: width = 2 × trim width + spine; height = trim height;
  0.125 in bleed on all sides.
* **ImageWrap hardcover**: per-size panel width and height (larger than the
  trim, e.g. Standard Landscape 9.7635 × 8.388 in); the total width is
  rounded to 3 decimals like Blurb does; 0.306 in wrap on all sides.
* **Dust jacket**: photo books keep a constant jacket width and the flaps
  absorb the spine (flap = (total − 2 × panel − spine) / 2, rounded to a
  whole point); trade books use fixed 3.375 in flaps. 0.125 in bleed.

## Spine widths

Spine width depends on page count, paper and cover type (hardcovers use board
spines). The step tables were obtained by binary-searching every boundary over
even page counts. Examples (Standard paper):

Softcover, Standard paper: 0.056 in (20–28 pages), 0.125 (30–56),
0.181 (58–84), 0.25 (86–112), 0.306 (114–140) … 1.0 in (422–440) — one
1/16 in step every 28 pages.

Hardcover (dust jacket and ImageWrap), Standard paper: 0.458 in (20–72),
0.569 (74–146), 0.75 (148–220), 0.917 (222–294), 1.097 (296–368),
1.236 (370–440).

Trade softcover with standard/economy paper matches
`ceil(pages × 0.1875 pt)` at every sampled page count. **Trade B&W softcover** is interpolated from samples
and may be off by about 1 pt; the export panel marks it as approximate.

If Blurb changes its calculator, re-check these values and update the tables.

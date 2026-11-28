//! Blurb (PDF to Book) product specifications.
//!
//! Values were taken from Blurb's public "PDF to Book" specification
//! calculator (blurb.com/make/pdf_to_book/booksize_calculator) in
//! November 2026. Blurb reports everything in inches with three decimals;
//! we keep the same numbers so exported PDFs match the calculator exactly.
//! Spine widths are step functions of page count and paper; the tables
//! below list the first page count at which each width applies.
//! If Blurb changes its specs, update this file (and `docs/blurb-specs.md`).

use serde::Serialize;

use crate::geom::{inches, Rect};
use crate::layout::{cover_from_parts, CoverGeom};
use crate::model::CoverKind;

/// Interior bleed: 0.125 in on the top, bottom and outside edge.
pub const BLEED: f64 = 9.0;
/// ImageWrap covers wrap 0.306 in around the boards on every side.
pub const IMAGEWRAP_WRAP_IN: f64 = 0.306;
pub const COVER_BLEED_IN: f64 = 0.125;
/// Safe area inset from trim (outside edges).
pub const SAFE_IN: f64 = 0.25;
/// Safe area inset from the gutter (binding edge) on interior pages.
pub const GUTTER_SAFE_IN: f64 = 0.625;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Paper {
    pub id: &'static str,
    pub name: &'static str,
    pub max_pages: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    /// Blurb's `book_type` id.
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    /// Trim size of an interior page, points.
    pub trim_w: f64,
    pub trim_h: f64,
    pub covers: &'static [CoverKind],
    pub papers: &'static [&'static str],
    pub min_pages: usize,
    pub max_pages: usize,
    /// Dust jacket: board panel width (pt), jacket height (in), total width
    /// at the thinnest spine (pt).
    #[serde(skip)]
    pub dust_jacket: Option<(f64, f64, f64)>,
    /// Dust jacket flaps are a fixed width (pt) instead of absorbing the
    /// spine (trade books).
    #[serde(skip)]
    pub fixed_flap: Option<f64>,
    /// ImageWrap: panel width (in) and cover height (in), excluding wrap.
    #[serde(skip)]
    pub image_wrap: Option<(f64, f64)>,
    /// Which spine table family to use: "photo", "trade" or "magazine".
    #[serde(skip)]
    pub family: &'static str,
}

use CoverKind::{DustJacket as DJ, ImageWrap as IW, Softcover as SC};

pub static PAPERS: &[Paper] = &[
    Paper { id: "standard", name: "Standard", max_pages: 440 },
    Paper { id: "premium-matte", name: "Premium (lustre or matte)", max_pages: 240 },
    Paper { id: "premium-glossy", name: "Premium (lustre or matte)", max_pages: 140 },
    Paper { id: "pro-uncoated-paper", name: "Mohawk Superfine Eggshell", max_pages: 240 },
    Paper { id: "pro-medium-gloss-paper", name: "Mohawk proPhoto Pearl", max_pages: 240 },
    Paper { id: "standard_trade_matte_paper", name: "Standard Trade", max_pages: 480 },
    Paper { id: "economy_trade_matte_paper", name: "Economy Trade", max_pages: 480 },
    Paper { id: "standard_trade_bw_matte_paper", name: "Standard Trade B&W", max_pages: 480 },
    Paper { id: "velvet_paper", name: "Premium Magazine", max_pages: 240 },
];

const PHOTO_PAPERS: &[&str] = &["standard", "premium-matte", "pro-uncoated-paper", "pro-medium-gloss-paper"];
const TRADE_PAPERS: &[&str] =
    &["standard_trade_matte_paper", "economy_trade_matte_paper", "standard_trade_bw_matte_paper"];

const fn pt(v: f64) -> f64 {
    v * 72.0
}

pub static PRODUCTS: &[Product] = &[
    Product {
        id: "mini_square",
        name: "Mini Square 5×5 in",
        category: "photo",
        trim_w: pt(5.0),
        trim_h: pt(5.0),
        covers: &[SC],
        papers: &["premium-glossy"],
        min_pages: 20,
        max_pages: 140,
        dust_jacket: None,
        fixed_flap: None,
        image_wrap: None,
        family: "photo",
    },
    Product {
        id: "small_square",
        name: "Small Square 7×7 in",
        category: "photo",
        trim_w: pt(6.75),
        trim_h: pt(6.625),
        covers: &[SC, DJ, IW],
        papers: PHOTO_PAPERS,
        min_pages: 20,
        max_pages: 440,
        dust_jacket: Some((516.0, 6.875, 1547.0)),
        fixed_flap: None,
        image_wrap: Some((6.986, 7.013)),
        family: "photo",
    },
    Product {
        id: "standard_portrait_true8x10",
        name: "Standard Portrait 8×10 in",
        category: "photo",
        trim_w: pt(8.0),
        trim_h: pt(10.0),
        covers: &[SC, DJ, IW],
        papers: PHOTO_PAPERS,
        min_pages: 20,
        max_pages: 440,
        dust_jacket: Some((603.0, 10.25, 1835.0)),
        fixed_flap: None,
        image_wrap: Some((8.25, 10.374)),
        family: "photo",
    },
    Product {
        id: "standard_landscape",
        name: "Standard Landscape 10×8 in",
        category: "photo",
        trim_w: pt(9.5),
        trim_h: pt(8.0),
        covers: &[SC, DJ, IW],
        papers: PHOTO_PAPERS,
        min_pages: 20,
        max_pages: 440,
        dust_jacket: Some((716.0, 8.25, 2069.0)),
        fixed_flap: None,
        image_wrap: Some((9.7635, 8.388)),
        family: "photo",
    },
    Product {
        id: "large_format_landscape",
        name: "Large Landscape 13×11 in",
        category: "photo",
        trim_w: pt(12.5),
        trim_h: pt(10.625),
        covers: &[DJ, IW],
        papers: PHOTO_PAPERS,
        min_pages: 20,
        max_pages: 440,
        dust_jacket: Some((931.0, 10.875, 2501.0)),
        fixed_flap: None,
        image_wrap: Some((12.75, 11.013)),
        family: "photo",
    },
    Product {
        id: "large_square",
        name: "Large Square 12×12 in",
        category: "photo",
        trim_w: pt(11.75),
        trim_h: pt(11.75),
        covers: &[DJ, IW],
        papers: PHOTO_PAPERS,
        min_pages: 20,
        max_pages: 440,
        dust_jacket: Some((879.0, 12.0, 2358.0)),
        fixed_flap: None,
        image_wrap: Some((11.9165, 12.138)),
        family: "photo",
    },
    Product {
        id: "ingram5x8",
        name: "Trade 5×8 in",
        category: "trade",
        trim_w: pt(5.0),
        trim_h: pt(8.0),
        covers: &[SC, DJ, IW],
        papers: TRADE_PAPERS,
        min_pages: 24,
        max_pages: 480,
        dust_jacket: Some((401.0, 8.25, 0.0)),
        fixed_flap: Some(243.0),
        image_wrap: Some((5.333, 8.249)),
        family: "trade",
    },
    Product {
        id: "ingram6x9",
        name: "Trade 6×9 in",
        category: "trade",
        trim_w: pt(6.0),
        trim_h: pt(9.0),
        covers: &[SC, DJ, IW],
        papers: TRADE_PAPERS,
        min_pages: 24,
        max_pages: 480,
        dust_jacket: Some((471.0, 9.25, 0.0)),
        fixed_flap: Some(243.0),
        image_wrap: Some((6.319, 9.249)),
        family: "trade",
    },
    Product {
        id: "ingram8x10",
        name: "Trade 8×10 in",
        category: "trade",
        trim_w: pt(8.0),
        trim_h: pt(10.0),
        covers: &[SC, IW],
        papers: TRADE_PAPERS,
        min_pages: 24,
        max_pages: 480,
        dust_jacket: None,
        fixed_flap: None,
        image_wrap: Some((8.319, 10.249)),
        family: "trade",
    },
    Product {
        id: "premium_magazine",
        name: "Premium Magazine 8.5×11 in",
        category: "magazine",
        trim_w: pt(8.5),
        trim_h: pt(11.0),
        covers: &[SC],
        papers: &["velvet_paper"],
        min_pages: 20,
        max_pages: 240,
        dust_jacket: None,
        fixed_flap: None,
        image_wrap: None,
        family: "magazine",
    },
];

pub fn product(id: &str) -> Option<&'static Product> {
    PRODUCTS.iter().find(|p| p.id == id)
}

pub fn paper(id: &str) -> Option<&'static Paper> {
    PAPERS.iter().find(|p| p.id == id)
}

/// Inclusive (min, max) interior page counts.
pub fn page_limits(product: &Product, paper_id: &str, _cover: CoverKind) -> (usize, usize) {
    let paper_max = paper(paper_id).map(|p| p.max_pages).unwrap_or(product.max_pages);
    (product.min_pages, product.max_pages.min(paper_max))
}

/// (first page count, spine width in inches)
type Steps = &'static [(usize, f64)];

// -- spine tables (filled from the calculator) -----------------------------
include!("blurb_spines.rs");

fn lookup(steps: Steps, pages: usize) -> f64 {
    let mut v = steps.first().map(|s| s.1).unwrap_or(0.0);
    for &(from, w) in steps {
        if pages >= from {
            v = w;
        } else {
            break;
        }
    }
    v
}

fn interpolate_pt(samples: &[(usize, f64)], pages: usize) -> f64 {
    let first = samples[0];
    if pages <= first.0 {
        return first.1;
    }
    for w in samples.windows(2) {
        let ((p0, v0), (p1, v1)) = (w[0], w[1]);
        if pages <= p1 {
            let t = (pages - p0) as f64 / (p1 - p0) as f64;
            return (v0 + (v1 - v0) * t).round();
        }
    }
    samples[samples.len() - 1].1
}

fn is_hard(cover: CoverKind) -> bool {
    matches!(cover, CoverKind::DustJacket | CoverKind::ImageWrap)
}

/// Spine width in inches as reported by Blurb.
pub fn spine_width_in(product: &Product, cover: CoverKind, paper_id: &str, pages: usize) -> f64 {
    let hard = is_hard(cover);
    match product.family {
        "trade" => {
            let bw = paper_id == "standard_trade_bw_matte_paper";
            match (bw, hard) {
                (false, false) => (pages as f64 * 0.1875).ceil() / 72.0,
                (false, true) => lookup(TRADE_STANDARD_HARD, pages),
                (true, false) => interpolate_pt(TRADE_BW_SOFT_SAMPLES, pages) / 72.0,
                (true, true) => lookup(TRADE_BW_HARD, pages),
            }
        }
        _ => {
            let fam = match paper_id {
                "premium-matte" | "premium-glossy" => 1,
                "pro-uncoated-paper" | "pro-medium-gloss-paper" => 2,
                _ => 0,
            };
            let table = match (fam, hard) {
                (0, false) => PHOTO_STANDARD_SOFT,
                (0, true) => PHOTO_STANDARD_HARD,
                (1, false) => PHOTO_PREMIUM_SOFT,
                (1, true) => PHOTO_PREMIUM_HARD,
                (2, false) => PHOTO_PRO_SOFT,
                _ => PHOTO_PRO_HARD,
            };
            lookup(table, pages)
        }
    }
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// Cover geometry (points) for a Blurb product.
pub fn cover_geometry(product_id: &str, cover: CoverKind, paper_id: &str, pages: usize) -> Option<CoverGeom> {
    let p = product(product_id)?;
    let spine_in = spine_width_in(p, cover, paper_id, pages);
    let safe = inches(SAFE_IN);
    Some(match cover {
        CoverKind::Softcover | CoverKind::Wrap => cover_from_parts(
            CoverKind::Softcover,
            p.trim_w,
            p.trim_h,
            inches(spine_in),
            0.0,
            inches(COVER_BLEED_IN),
            safe,
        ),
        CoverKind::DustJacket => {
            let (panel, h_in, total) = p.dust_jacket?;
            let spine = (spine_in * 72.0).round();
            let flap = match p.fixed_flap {
                Some(f) => f,
                // Flaps absorb the spine so the jacket stays the same width.
                None => ((total - 2.0 * panel - spine) / 2.0 + 0.5).floor(),
            };
            cover_from_parts(CoverKind::DustJacket, panel, inches(h_in), spine, flap, inches(COVER_BLEED_IN), safe)
        }
        CoverKind::ImageWrap => {
            let (panel_in, h_in) = p.image_wrap?;
            // Blurb rounds the total trim width to 3 decimals.
            let total_in = round3(2.0 * panel_in + spine_in);
            let panel = inches((total_in - spine_in) / 2.0);
            cover_from_parts(
                CoverKind::ImageWrap,
                panel,
                inches(h_in),
                inches(spine_in),
                0.0,
                inches(IMAGEWRAP_WRAP_IN),
                safe,
            )
        }
    })
}

/// Interior page PDF size in points (trim + bleed on top, bottom, outside).
pub fn page_pdf_size(p: &Product) -> (f64, f64) {
    (p.trim_w + BLEED, p.trim_h + 2.0 * BLEED)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverSpec {
    pub spine_in: f64,
    pub trim: Rect,
    pub pdf_w_in: f64,
    pub pdf_h_in: f64,
    pub flap_in: f64,
    pub bleed_in: f64,
}

/// Human-facing cover spec in inches (for the export panel).
pub fn cover_spec(product_id: &str, cover: CoverKind, paper_id: &str, pages: usize) -> Option<CoverSpec> {
    let g = cover_geometry(product_id, cover, paper_id, pages)?;
    let b = g.bleed_rect();
    Some(CoverSpec {
        spine_in: round3(g.spine.w / 72.0),
        trim: g.trim(),
        pdf_w_in: round3(b.w / 72.0),
        pdf_h_in: round3(b.h / 72.0),
        flap_in: round3(g.flap / 72.0),
        bleed_in: round3(g.bleed / 72.0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dims(product: &str, cover: CoverKind, paper: &str, pages: usize) -> (f64, f64, f64) {
        let s = cover_spec(product, cover, paper, pages).unwrap();
        (s.pdf_w_in, s.pdf_h_in, s.spine_in)
    }

    /// Spot checks against values reported by Blurb's calculator.
    #[test]
    fn matches_blurb_calculator() {
        assert_eq!(dims("small_square", SC, "standard", 20), (13.806, 6.875, 0.056));
        assert_eq!(dims("small_square", DJ, "standard", 20), (21.736, 7.125, 0.458));
        assert_eq!(dims("small_square", DJ, "standard", 240), (21.75, 7.125, 0.917));
        assert_eq!(dims("small_square", IW, "standard", 20), (15.042, 7.625, 0.458));
        assert_eq!(dims("standard_portrait_true8x10", IW, "standard", 100), (17.681, 10.986, 0.569));
        assert_eq!(dims("standard_landscape", SC, "standard", 440), (20.25, 8.25, 1.0));
        assert_eq!(dims("standard_landscape", DJ, "standard", 160), (28.986 + 0.014, 8.5, 0.75));
        assert_eq!(dims("standard_landscape", IW, "standard", 240), (21.056, 9.0, 0.917));
        assert_eq!(dims("large_square", DJ, "standard", 240), (33.0, 12.25, 0.917));
        assert_eq!(dims("large_square", DJ, "standard", 20), (33.014, 12.25, 0.458));
        assert_eq!(dims("ingram6x9", SC, "standard_trade_matte_paper", 100), (12.514, 9.25, 0.264));
        assert_eq!(dims("ingram6x9", DJ, "standard_trade_matte_paper", 240), (20.833, 9.5, 0.75));
        assert_eq!(dims("ingram6x9", IW, "standard_trade_matte_paper", 100), (13.625, 9.861, 0.375));
        assert_eq!(dims("premium_magazine", SC, "velvet_paper", 240), (17.806, 11.25, 0.556));
    }

    #[test]
    fn interior_page_size() {
        let p = product("small_square").unwrap();
        let (w, h) = page_pdf_size(p);
        assert_eq!((w / 72.0, h / 72.0), (6.875, 6.875));
    }
}

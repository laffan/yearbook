//! Built-in layout templates. A template is a set of photo slots described
//! on a grid; slots are resolved to concrete frames using the project's
//! page size, margin and gap.

use serde::Serialize;

use crate::geom::Rect;
use crate::layout::{page_bleed, page_trim, spread_width, Side};
use crate::model::{Format, LayoutPrefs};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    /// Fills a single page.
    Page,
    /// Spans both pages of a spread.
    Spread,
}

/// (column, row, column span, row span)
type Cell = (u8, u8, u8, u8);

pub struct TemplateDef {
    pub id: &'static str,
    pub name: &'static str,
    pub scope: Scope,
    /// Slots extend into the bleed instead of respecting margins.
    pub bleed: bool,
    /// Multiplier applied to the project margin.
    pub margin_scale: f64,
    pub cols: u8,
    pub rows: u8,
    pub cells: &'static [Cell],
}

#[allow(clippy::too_many_arguments)]
const fn t(
    id: &'static str,
    name: &'static str,
    scope: Scope,
    bleed: bool,
    margin_scale: f64,
    cols: u8,
    rows: u8,
    cells: &'static [Cell],
) -> TemplateDef {
    TemplateDef { id, name, scope, bleed, margin_scale, cols, rows, cells }
}

use Scope::{Page as P, Spread as S};

pub static TEMPLATES: &[TemplateDef] = &[
    t("full-bleed", "Full bleed", P, true, 1.0, 1, 1, &[(0, 0, 1, 1)]),
    t("single", "Single", P, false, 1.0, 1, 1, &[(0, 0, 1, 1)]),
    t("single-classic", "Classic", P, false, 2.0, 1, 1, &[(0, 0, 1, 1)]),
    t("two-columns", "Two columns", P, false, 1.0, 2, 1, &[(0, 0, 1, 1), (1, 0, 1, 1)]),
    t("two-rows", "Two rows", P, false, 1.0, 1, 2, &[(0, 0, 1, 1), (0, 1, 1, 1)]),
    t("bleed-two-rows", "Two rows, full bleed", P, true, 1.0, 1, 2, &[(0, 0, 1, 1), (0, 1, 1, 1)]),
    t(
        "feature-left",
        "Feature + two",
        P,
        false,
        1.0,
        3,
        2,
        &[(0, 0, 2, 2), (2, 0, 1, 1), (2, 1, 1, 1)],
    ),
    t(
        "feature-top",
        "Feature top + two",
        P,
        false,
        1.0,
        2,
        3,
        &[(0, 0, 2, 2), (0, 2, 1, 1), (1, 2, 1, 1)],
    ),
    t("three-columns", "Three columns", P, false, 1.0, 3, 1, &[(0, 0, 1, 1), (1, 0, 1, 1), (2, 0, 1, 1)]),
    t("three-rows", "Three rows", P, false, 1.0, 1, 3, &[(0, 0, 1, 1), (0, 1, 1, 1), (0, 2, 1, 1)]),
    t(
        "grid-4",
        "Grid of four",
        P,
        false,
        1.0,
        2,
        2,
        &[(0, 0, 1, 1), (1, 0, 1, 1), (0, 1, 1, 1), (1, 1, 1, 1)],
    ),
    t(
        "feature-strip",
        "Feature + strip",
        P,
        false,
        1.0,
        3,
        3,
        &[(0, 0, 3, 2), (0, 2, 1, 1), (1, 2, 1, 1), (2, 2, 1, 1)],
    ),
    t(
        "grid-6",
        "Grid of six",
        P,
        false,
        1.0,
        2,
        3,
        &[(0, 0, 1, 1), (1, 0, 1, 1), (0, 1, 1, 1), (1, 1, 1, 1), (0, 2, 1, 1), (1, 2, 1, 1)],
    ),
    t(
        "grid-6-wide",
        "Grid of six (wide)",
        P,
        false,
        1.0,
        3,
        2,
        &[(0, 0, 1, 1), (1, 0, 1, 1), (2, 0, 1, 1), (0, 1, 1, 1), (1, 1, 1, 1), (2, 1, 1, 1)],
    ),
    t(
        "grid-9",
        "Grid of nine",
        P,
        false,
        1.0,
        3,
        3,
        &[
            (0, 0, 1, 1),
            (1, 0, 1, 1),
            (2, 0, 1, 1),
            (0, 1, 1, 1),
            (1, 1, 1, 1),
            (2, 1, 1, 1),
            (0, 2, 1, 1),
            (1, 2, 1, 1),
            (2, 2, 1, 1),
        ],
    ),
    t("panorama-bleed", "Panorama, full bleed", S, true, 1.0, 1, 1, &[(0, 0, 1, 1)]),
    t("panorama", "Panorama", S, false, 1.0, 1, 1, &[(0, 0, 1, 1)]),
    t(
        "panorama-strip",
        "Panorama + strip",
        S,
        false,
        1.0,
        4,
        3,
        &[(0, 0, 4, 2), (0, 2, 1, 1), (1, 2, 1, 1), (2, 2, 1, 1), (3, 2, 1, 1)],
    ),
    t(
        "spread-grid-8",
        "Grid of eight",
        S,
        false,
        1.0,
        4,
        2,
        &[
            (0, 0, 1, 1),
            (1, 0, 1, 1),
            (2, 0, 1, 1),
            (3, 0, 1, 1),
            (0, 1, 1, 1),
            (1, 1, 1, 1),
            (2, 1, 1, 1),
            (3, 1, 1, 1),
        ],
    ),
];

pub fn find(id: &str) -> Option<&'static TemplateDef> {
    TEMPLATES.iter().find(|t| t.id == id)
}

/// Resolve a template to slot rectangles (spread coordinates). For page
/// templates `side` chooses the page; spread templates ignore it.
pub fn resolve(def: &TemplateDef, format: &Format, prefs: &LayoutPrefs, side: Side) -> Vec<Rect> {
    let b = format.bleed;
    let (trim, bleed) = match def.scope {
        Scope::Page => (page_trim(format, side), page_bleed(format, side)),
        Scope::Spread => {
            let r = Rect::new(0.0, 0.0, spread_width(format), format.height);
            (r, r.outset(b, b, b, b))
        }
    };
    resolve_in(def, trim, bleed, prefs)
}

/// Resolve a template inside an arbitrary trim box. Full-bleed templates
/// fill `bleed` instead of the margin box.
pub fn resolve_in(def: &TemplateDef, trim: Rect, bleed: Rect, prefs: &LayoutPrefs) -> Vec<Rect> {
    let bx = if def.bleed {
        bleed
    } else {
        let m = prefs.margin * def.margin_scale;
        trim.outset(-m, -m, -m, -m)
    };
    grid_rects(bx, def.cols, def.rows, prefs.gap, def.cells)
}

fn grid_rects(bx: Rect, cols: u8, rows: u8, gap: f64, cells: &[Cell]) -> Vec<Rect> {
    let cols_f = cols as f64;
    let rows_f = rows as f64;
    let cw = ((bx.w - gap * (cols_f - 1.0)) / cols_f).max(1.0);
    let rh = ((bx.h - gap * (rows_f - 1.0)) / rows_f).max(1.0);
    cells
        .iter()
        .map(|&(c, r, cs, rs)| {
            let x = bx.x + c as f64 * (cw + gap);
            let y = bx.y + r as f64 * (rh + gap);
            let w = cs as f64 * cw + (cs as f64 - 1.0) * gap;
            let h = rs as f64 * rh + (rs as f64 - 1.0) * gap;
            Rect::new(x, y, w, h)
        })
        .collect()
}

/// Template description sent to the UI / agents, with slots expressed as
/// fractions of the page (or spread) trim box for drawing previews.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateInfo {
    pub id: &'static str,
    pub name: &'static str,
    pub scope: Scope,
    pub photo_count: usize,
    pub bleed: bool,
    /// Normalised slot rectangles (0..1 of the trim box; full-bleed slots
    /// extend slightly beyond).
    pub slots: Vec<Rect>,
    /// Width / height of each slot at the project's page size.
    pub aspects: Vec<f64>,
}

pub fn catalog(format: &Format, prefs: &LayoutPrefs) -> Vec<TemplateInfo> {
    TEMPLATES
        .iter()
        .map(|def| {
            let rects = resolve(def, format, prefs, Side::Right);
            let (ox, w) = match def.scope {
                Scope::Page => (format.width, format.width),
                Scope::Spread => (0.0, spread_width(format)),
            };
            let h = format.height;
            TemplateInfo {
                id: def.id,
                name: def.name,
                scope: def.scope,
                photo_count: def.cells.len(),
                bleed: def.bleed,
                slots: rects
                    .iter()
                    .map(|r| Rect::new((r.x - ox) / w, r.y / h, r.w / w, r.h / h))
                    .collect(),
                aspects: rects.iter().map(|r| r.w / r.h).collect(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Target;

    fn fmt() -> Format {
        Format { target: Target::Diy, width: 576.0, height: 720.0, bleed: 9.0, blurb: None }
    }

    #[test]
    fn spread_grid_gap_is_centred_on_gutter() {
        let def = find("spread-grid-8").unwrap();
        let rects = resolve(def, &fmt(), &LayoutPrefs::default(), Side::Left);
        let gutter = 576.0;
        let gap_mid = (rects[1].right() + rects[2].x) / 2.0;
        assert!((gap_mid - gutter).abs() < 1e-6);
    }

    #[test]
    fn full_bleed_page_covers_bleed_box() {
        let def = find("full-bleed").unwrap();
        let r = resolve(def, &fmt(), &LayoutPrefs::default(), Side::Right)[0];
        assert_eq!(r, Rect::new(576.0, -9.0, 585.0, 738.0));
    }
}

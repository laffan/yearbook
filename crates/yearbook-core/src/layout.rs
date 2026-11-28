//! Page and cover geometry derived from a project's format.

use serde::{Deserialize, Serialize};

use crate::blurb;
use crate::geom::Rect;
use crate::model::{CoverBasis, CoverKind, Format, Frame, Project, Target};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Left,
    Right,
}

/// One printed interior page and where it sits on its spread.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSlot {
    /// 1-based page number.
    pub number: usize,
    pub spread_index: usize,
    pub side: Side,
    /// Trim box in spread coordinates.
    pub trim: Rect,
    /// Trim plus bleed on the top, bottom and outside edge.
    pub bleed: Rect,
}

pub fn spread_width(f: &Format) -> f64 {
    f.width * 2.0
}

pub fn page_trim(f: &Format, side: Side) -> Rect {
    match side {
        Side::Left => Rect::new(0.0, 0.0, f.width, f.height),
        Side::Right => Rect::new(f.width, 0.0, f.width, f.height),
    }
}

pub fn page_bleed(f: &Format, side: Side) -> Rect {
    let b = f.bleed;
    match side {
        Side::Left => page_trim(f, side).outset(b, b, 0.0, b),
        Side::Right => page_trim(f, side).outset(0.0, b, b, b),
    }
}

/// Sides of spread `index` that hold printed pages.
pub fn active_sides(spread_count: usize, index: usize) -> Vec<Side> {
    if spread_count == 0 || index >= spread_count {
        return vec![];
    }
    if spread_count == 1 {
        return vec![Side::Right];
    }
    if index == 0 {
        vec![Side::Right]
    } else if index == spread_count - 1 {
        vec![Side::Left]
    } else {
        vec![Side::Left, Side::Right]
    }
}

/// Page number shown on a given side of a spread, if that side is printed.
pub fn page_number(spread_count: usize, index: usize, side: Side) -> Option<usize> {
    if !active_sides(spread_count, index).contains(&side) {
        return None;
    }
    Some(match side {
        Side::Left => 2 * index,
        Side::Right => 2 * index + 1,
    })
}

/// All interior pages in reading order.
pub fn pages(project: &Project) -> Vec<PageSlot> {
    let n = project.spreads.len();
    let mut out = Vec::new();
    for i in 0..n {
        for side in active_sides(n, i) {
            out.push(PageSlot {
                number: page_number(n, i, side).unwrap(),
                spread_index: i,
                side,
                trim: page_trim(&project.format, side),
                bleed: page_bleed(&project.format, side),
            });
        }
    }
    out
}

/// Geometry of a wrap-around cover. Coordinates have their origin at the
/// top-left trim corner; panels are laid out
/// `[flap] [back] [spine] [front] [flap]`.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverGeom {
    pub kind: CoverKind,
    pub width: f64,
    pub height: f64,
    /// Bleed (or board wrap for ImageWrap) added on all four sides.
    pub bleed: f64,
    pub flap: f64,
    pub back: Rect,
    pub spine: Rect,
    pub front: Rect,
    /// Distance from trim that critical content should stay inside.
    pub safe: f64,
}

impl CoverGeom {
    pub fn basis(&self) -> CoverBasis {
        CoverBasis {
            width: self.width,
            height: self.height,
            flap: self.flap,
            spine_x: self.spine.x,
            spine_w: self.spine.w,
        }
    }

    pub fn trim(&self) -> Rect {
        Rect::new(0.0, 0.0, self.width, self.height)
    }

    pub fn bleed_rect(&self) -> Rect {
        let b = self.bleed;
        self.trim().outset(b, b, b, b)
    }
}

/// Build cover geometry from panel width, spine, flap and height.
pub fn cover_from_parts(
    kind: CoverKind,
    panel_w: f64,
    height: f64,
    spine_w: f64,
    flap: f64,
    bleed: f64,
    safe: f64,
) -> CoverGeom {
    let back = Rect::new(flap, 0.0, panel_w, height);
    let spine = Rect::new(flap + panel_w, 0.0, spine_w, height);
    let front = Rect::new(spine.right(), 0.0, panel_w, height);
    CoverGeom {
        kind,
        width: front.right() + flap,
        height,
        bleed,
        flap,
        back,
        spine,
        front,
        safe,
    }
}

/// Current cover geometry for a project (None if it has no cover).
pub fn cover_geometry(project: &Project) -> Option<CoverGeom> {
    project.cover.as_ref()?;
    let f = &project.format;
    let pages = project.page_count();
    match (f.target, &f.blurb) {
        (Target::Blurb, Some(b)) => blurb::cover_geometry(&b.product, b.cover, &b.paper, pages),
        _ => {
            let spine = project.export.diy.spine_width.max(0.0);
            Some(cover_from_parts(CoverKind::Wrap, f.width, f.height, spine, 0.0, f.bleed, 18.0))
        }
    }
}

/// Move cover frames so they stay on the same panel when the cover geometry
/// changes (e.g. the spine grows because pages were added).
pub fn reflow_cover(project: &mut Project) {
    let Some(geom) = cover_geometry(project) else {
        project.cover_basis = None;
        return;
    };
    let new_basis = geom.basis();
    if let (Some(old), Some(cover)) = (project.cover_basis, project.cover.as_mut()) {
        if old != new_basis {
            for fr in cover.frames.iter_mut() {
                let dx = cover_shift(&old, &new_basis, fr);
                fr.x += dx;
                if (old.height - new_basis.height).abs() > 0.01 && old.height > 0.0 {
                    let k = new_basis.height / old.height;
                    fr.y *= k;
                    fr.h *= k;
                }
            }
        }
    }
    project.cover_basis = Some(new_basis);
}

fn cover_shift(old: &CoverBasis, new: &CoverBasis, fr: &Frame) -> f64 {
    let cx = fr.x + fr.w / 2.0;
    let old_back_x = old.flap;
    let old_front_x = old.spine_x + old.spine_w;
    let new_front_x = new.spine_x + new.spine_w;
    if cx < old.flap {
        0.0
    } else if cx < old.spine_x {
        new.flap - old_back_x
    } else if cx <= old_front_x {
        (new.spine_x + new.spine_w / 2.0) - (old.spine_x + old.spine_w / 2.0)
    } else if cx <= old.width - old.flap {
        new_front_x - old_front_x
    } else {
        new.width - old.width
    }
}

/// Size of the editing canvas for a spread (trim size, without bleed).
pub fn canvas_size(project: &Project, spread_id: &str) -> (f64, f64) {
    if project.is_cover(spread_id) {
        if let Some(g) = cover_geometry(project) {
            return (g.width, g.height);
        }
    }
    (spread_width(&project.format), project.format.height)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_numbering_follows_book_convention() {
        // 4 spreads -> pages: [_,1] [2,3] [4,5] [6,_]
        assert_eq!(active_sides(4, 0), vec![Side::Right]);
        assert_eq!(page_number(4, 0, Side::Right), Some(1));
        assert_eq!(page_number(4, 1, Side::Left), Some(2));
        assert_eq!(page_number(4, 2, Side::Right), Some(5));
        assert_eq!(page_number(4, 3, Side::Left), Some(6));
        assert_eq!(page_number(4, 3, Side::Right), None);
    }
}

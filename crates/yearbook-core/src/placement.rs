//! How a photo sits inside a frame. Shared by the PDF exporter and the
//! raster preview; the UI implements the same maths in TypeScript
//! (`src/lib/placement.ts`).

use crate::geom::{Affine, Rect};
use crate::model::Frame;

/// Smallest scale (points per image pixel) at which an image rotated by
/// `rot_deg` still covers a `w`×`h` frame.
pub fn cover_scale(w: f64, h: f64, iw: f64, ih: f64, rot_deg: f64) -> f64 {
    let r = rot_deg.to_radians();
    let (s, c) = (r.sin().abs(), r.cos().abs());
    ((w * c + h * s) / iw).max((w * s + h * c) / ih)
}

/// Frame-local coordinates (0..w, 0..h, y down) → spread coordinates.
pub fn frame_to_spread(f: &Frame) -> Affine {
    Affine::translate(-f.w / 2.0, -f.h / 2.0)
        .then(&Affine::rotate_deg(f.rotation))
        .then(&Affine::translate(f.x + f.w / 2.0, f.y + f.h / 2.0))
}

/// Image pixel coordinates (0..iw, 0..ih, y down) → frame-local coordinates.
pub fn image_to_frame(f: &Frame, iw: f64, ih: f64) -> Affine {
    let s = cover_scale(f.w, f.h, iw, ih, f.crop.rotation) * f.crop.zoom;
    Affine::translate(-iw / 2.0, -ih / 2.0)
        .then(&Affine::scale(s, s))
        .then(&Affine::rotate_deg(f.crop.rotation))
        .then(&Affine::translate(f.w / 2.0 + f.crop.x * f.w, f.h / 2.0 + f.crop.y * f.h))
}

/// Points per image pixel for a placed image.
pub fn image_scale(f: &Frame, iw: f64, ih: f64) -> f64 {
    cover_scale(f.w, f.h, iw, ih, f.crop.rotation) * f.crop.zoom
}

/// Effective print resolution of a placed image in pixels per inch.
pub fn effective_dpi(f: &Frame, iw: f64, ih: f64) -> f64 {
    72.0 / image_scale(f, iw, ih)
}

/// Clip a convex polygon against an axis-aligned rectangle
/// (Sutherland–Hodgman).
pub fn clip_polygon(poly: &[(f64, f64)], r: &Rect) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = poly.to_vec();
    let edges: [(usize, f64, bool); 4] = [(0, r.x, true), (0, r.right(), false), (1, r.y, true), (1, r.bottom(), false)];
    for (axis, bound, keep_greater) in edges {
        if out.is_empty() {
            break;
        }
        let input = std::mem::take(&mut out);
        let inside = |p: &(f64, f64)| {
            let v = if axis == 0 { p.0 } else { p.1 };
            if keep_greater {
                v >= bound
            } else {
                v <= bound
            }
        };
        for i in 0..input.len() {
            let cur = input[i];
            let prev = input[(i + input.len() - 1) % input.len()];
            let (ci, pi) = (inside(&cur), inside(&prev));
            if ci != pi {
                let (a, b) = if axis == 0 { (prev.0, cur.0) } else { (prev.1, cur.1) };
                let t = (bound - a) / (b - a);
                out.push((prev.0 + (cur.0 - prev.0) * t, prev.1 + (cur.1 - prev.1) * t));
            }
            if ci {
                out.push(cur);
            }
        }
    }
    out
}

/// Corners of a frame in spread coordinates (rotation applied).
pub fn frame_corners(f: &Frame) -> Vec<(f64, f64)> {
    let m = frame_to_spread(f);
    [(0.0, 0.0), (f.w, 0.0), (f.w, f.h), (0.0, f.h)].iter().map(|&(x, y)| m.apply(x, y)).collect()
}

/// Region of the source image (pixel rect, clamped to the image) that is
/// visible through the frame within `clip` (spread coordinates).
pub fn visible_source_rect(f: &Frame, iw: f64, ih: f64, clip: &Rect) -> Option<Rect> {
    let poly = clip_polygon(&frame_corners(f), clip);
    if poly.len() < 3 {
        return None;
    }
    let to_img = image_to_frame(f, iw, ih).then(&frame_to_spread(f)).invert()?;
    let pts: Vec<(f64, f64)> = poly.iter().map(|&(x, y)| to_img.apply(x, y)).collect();
    let bb = Rect::from_points(&pts).outset(2.0, 2.0, 2.0, 2.0);
    bb.intersect(&Rect::new(0.0, 0.0, iw, ih))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Crop;

    fn frame(w: f64, h: f64) -> Frame {
        Frame { id: "f".into(), x: 100.0, y: 50.0, w, h, rotation: 0.0, photo_id: None, crop: Crop::reset(), text: None }
    }

    #[test]
    fn default_placement_covers_and_centres() {
        let f = frame(200.0, 100.0);
        // 3000x1000 image: height-limited -> scale 0.1, width 300pt overflows 200pt frame.
        let m = image_to_frame(&f, 3000.0, 1000.0);
        let (cx, cy) = m.apply(1500.0, 500.0);
        assert!((cx - 100.0).abs() < 1e-9 && (cy - 50.0).abs() < 1e-9);
        let (x0, y0) = m.apply(0.0, 0.0);
        assert!((x0 + 50.0).abs() < 1e-9 && y0.abs() < 1e-9);
        let vis = visible_source_rect(&f, 3000.0, 1000.0, &Rect::new(0.0, 0.0, 1000.0, 1000.0)).unwrap();
        assert!((vis.x - 498.0).abs() < 1e-6 && (vis.w - 2004.0).abs() < 1e-6);
    }

    #[test]
    fn rotated_cover_scale_is_larger() {
        assert!(cover_scale(100.0, 100.0, 100.0, 100.0, 45.0) > 1.4);
        assert!((cover_scale(100.0, 100.0, 100.0, 100.0, 0.0) - 1.0).abs() < 1e-12);
    }

    #[test]
    fn clip_square_by_rect() {
        let sq = vec![(0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 10.0)];
        let c = clip_polygon(&sq, &Rect::new(5.0, -5.0, 20.0, 20.0));
        let bb = Rect::from_points(&c);
        assert_eq!(bb, Rect::new(5.0, 0.0, 5.0, 10.0));
    }
}

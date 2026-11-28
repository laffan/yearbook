//! Printer's marks for DIY output. Coordinates are PDF points (y up).

use pdf_writer::{Content, Name, Str};

use crate::geom::Rect;

pub struct MarkOpts {
    pub crop: bool,
    pub bleed: bool,
    /// x positions of vertical fold lines.
    pub folds: Vec<f64>,
}

const LEN: f64 = 18.0;
const GAP: f64 = 3.0;

fn line(c: &mut Content, x0: f64, y0: f64, x1: f64, y1: f64) {
    c.move_to(x0 as f32, y0 as f32);
    c.line_to(x1 as f32, y1 as f32);
}

/// Draw marks around `trim`, keeping them outside the bleed area.
pub fn draw(c: &mut Content, trim: &Rect, bleed: f64, o: &MarkOpts) {
    c.save_state();
    c.set_stroke_gray(0.0);
    c.set_line_width(0.3);
    let off = bleed + GAP;
    let (l, r, b, t) = (trim.x, trim.right(), trim.y, trim.bottom());
    if o.crop {
        for &(x, y, sx, sy) in &[(l, b, -1.0, -1.0), (r, b, 1.0, -1.0), (l, t, -1.0, 1.0), (r, t, 1.0, 1.0)] {
            // horizontal tick level with the trim edge
            line(c, x + sx * off, y, x + sx * (off + LEN), y);
            // vertical tick
            line(c, x, y + sy * off, x, y + sy * (off + LEN));
        }
        c.stroke();
    }
    if o.bleed && bleed > 0.5 {
        let (bl, br, bb, bt) = (l - bleed, r + bleed, b - bleed, t + bleed);
        c.set_line_width(0.25);
        c.set_dash_pattern([2.0, 1.5], 0.0);
        for &(x, y, sx, sy) in &[(bl, bb, -1.0, -1.0), (br, bb, 1.0, -1.0), (bl, bt, -1.0, 1.0), (br, bt, 1.0, 1.0)] {
            line(c, x + sx * GAP, y, x + sx * (GAP + LEN * 0.6), y);
            line(c, x, y + sy * GAP, x, y + sy * (GAP + LEN * 0.6));
        }
        c.stroke();
        c.set_dash_pattern([], 0.0);
    }
    if !o.folds.is_empty() {
        c.set_line_width(0.3);
        c.set_dash_pattern([3.0, 2.0], 0.0);
        for &x in &o.folds {
            line(c, x, t + off, x, t + off + LEN);
            line(c, x, b - off, x, b - off - LEN);
        }
        c.stroke();
        c.set_dash_pattern([], 0.0);
    }
    c.restore_state();
}

/// Small grey label in the slug area (Helvetica, WinAnsi; ASCII only).
pub fn label(c: &mut Content, x: f64, y: f64, text: &str) {
    c.save_state();
    c.set_fill_gray(0.35);
    c.begin_text();
    c.set_font(Name(b"F1"), 6.5);
    c.next_line(x as f32, y as f32);
    c.show(Str(text.as_bytes()));
    c.end_text();
    c.restore_state();
}

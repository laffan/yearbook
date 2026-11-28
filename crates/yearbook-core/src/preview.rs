//! Raster previews of spreads (PNG). Used by AI agents to look at a layout,
//! and by the CLI. Frames are numbered so an agent can refer to them.

use tiny_skia::{Color, FillRule, Mask, Paint, PathBuilder, Pixmap, PixmapPaint, Stroke, Transform};

use crate::error::{Error, Result};
use crate::geom::{Affine, Rect};
use crate::imaging;
use crate::layout;
use crate::model::*;
use crate::placement;
use crate::store::Store;
use crate::text;

pub struct PreviewOptions {
    pub width: u32,
    /// Draw frame numbers (1-based, in stacking order).
    pub labels: bool,
    /// Draw trim, gutter and safe-area guides.
    pub guides: bool,
}

impl Default for PreviewOptions {
    fn default() -> Self {
        Self { width: 1200, labels: true, guides: true }
    }
}

fn ts(a: &Affine) -> Transform {
    Transform::from_row(a.a as f32, a.b as f32, a.c as f32, a.d as f32, a.e as f32, a.f as f32)
}

fn rect_path(r: &Rect) -> Option<tiny_skia::Path> {
    tiny_skia::Rect::from_xywh(r.x as f32, r.y as f32, r.w.max(0.1) as f32, r.h.max(0.1) as f32)
        .map(PathBuilder::from_rect)
}

fn paint(r: u8, g: u8, b: u8, a: u8) -> Paint<'static> {
    let mut p = Paint::default();
    p.set_color_rgba8(r, g, b, a);
    p.anti_alias = true;
    p
}

fn hex(c: &str) -> Option<(u8, u8, u8)> {
    if !crate::ops::is_hex_color(c) {
        return None;
    }
    let v = u32::from_str_radix(&c[1..], 16).ok()?;
    Some(((v >> 16) as u8, (v >> 8) as u8, v as u8))
}

/// Render one spread (or the cover) to PNG bytes.
pub fn render_spread(
    store: &Store,
    lib: &Library,
    project: &Project,
    spread_id: &str,
    opts: &PreviewOptions,
) -> Result<Vec<u8>> {
    let spread = project.spread(spread_id).ok_or_else(|| Error::not_found("spread", spread_id))?;
    let is_cover = project.is_cover(spread_id);
    let cover = if is_cover { layout::cover_geometry(project) } else { None };
    let (cw, ch) = layout::canvas_size(project, spread_id);
    let bleed = cover.map(|g| g.bleed).unwrap_or(project.format.bleed);
    let pad = bleed.max(4.0);
    let scale = opts.width as f64 / (cw + 2.0 * pad);
    let w = opts.width;
    let h = ((ch + 2.0 * pad) * scale).ceil() as u32;
    let mut px = Pixmap::new(w, h.max(1)).ok_or_else(|| Error::msg("preview too large"))?;
    px.fill(Color::from_rgba8(214, 214, 218, 255));
    let to_canvas = Affine::translate(pad, pad).then(&Affine::scale(scale, scale));
    let tf = ts(&to_canvas);

    // Paper area (trim + bleed) for printed parts, with per-page colours.
    let printed: Vec<(Rect, Option<&String>)> = if is_cover {
        cover.map(|g| vec![(g.bleed_rect(), spread.background.as_ref())]).unwrap_or_default()
    } else {
        let n = project.spreads.len();
        let idx = project.spreads.iter().position(|s| s.id == spread_id).unwrap_or(0);
        layout::active_sides(n, idx)
            .iter()
            .map(|&s| (layout::page_bleed(&project.format, s), spread.page_background(s == layout::Side::Left)))
            .collect()
    };
    for (r, bg) in &printed {
        let bg = bg.and_then(|c| hex(c)).unwrap_or((255, 255, 255));
        if let Some(p) = rect_path(r) {
            px.fill_path(&p, &paint(bg.0, bg.1, bg.2, 255), FillRule::Winding, tf, None);
        }
    }

    for (i, f) in spread.frames.iter().enumerate() {
        if let Some(t) = &f.text {
            let frame_tf = placement::frame_to_spread(f).then(&to_canvas);
            draw_text(&mut px, t, f, &frame_tf);
            if opts.labels {
                let (x, y) = frame_tf.apply(0.0, 0.0);
                let x = (x as f32 + 4.0).clamp(2.0, w as f32 - 40.0);
                let y = (y as f32 + 4.0).clamp(2.0, h as f32 - 24.0);
                draw_number(&mut px, x, y, i + 1);
            }
            continue;
        }
        let f2s = placement::frame_to_spread(f);
        let frame_tf = f2s.then(&to_canvas);
        let local = Rect::new(0.0, 0.0, f.w, f.h);
        let Some(path) = rect_path(&local) else { continue };
        let photo = f.photo_id.as_ref().and_then(|id| lib.photo(id));
        let mut drew = false;
        if let Some(photo) = photo {
            if let Ok(bytes) = std::fs::read(store.preview_path(&photo.id)) {
                if let Ok(img) = imaging::decode_bytes(&bytes) {
                    let rgba = img.to_rgba8();
                    let (pw, ph) = (rgba.width(), rgba.height());
                    if let Some(size) = tiny_skia::IntSize::from_wh(pw, ph) {
                        if let Some(src) = Pixmap::from_vec(rgba.into_raw(), size) {
                            let mut mask = Mask::new(w, h).ok_or_else(|| Error::msg("mask"))?;
                            mask.fill_path(&path, FillRule::Winding, true, ts(&frame_tf));
                            let k = photo.width as f64 / pw as f64;
                            let img_tf = Affine::scale(k, k)
                                .then(&placement::image_to_frame(f, photo.width as f64, photo.height as f64))
                                .then(&frame_tf);
                            let pp = PixmapPaint { quality: tiny_skia::FilterQuality::Bilinear, ..Default::default() };
                            px.draw_pixmap(0, 0, src.as_ref(), &pp, ts(&img_tf), Some(&mask));
                            drew = true;
                        }
                    }
                }
            }
        }
        if !drew {
            let fill = if photo.is_some() || f.photo_id.is_none() { paint(229, 231, 235, 255) } else { paint(254, 202, 202, 255) };
            px.fill_path(&path, &fill, FillRule::Winding, ts(&frame_tf), None);
            // diagonal cross for empty frames
            let mut pb = PathBuilder::new();
            pb.move_to(0.0, 0.0);
            pb.line_to(f.w as f32, f.h as f32);
            pb.move_to(f.w as f32, 0.0);
            pb.line_to(0.0, f.h as f32);
            if let Some(p) = pb.finish() {
                let st = Stroke { width: (1.0 / scale) as f32, ..Default::default() };
                px.stroke_path(&p, &paint(156, 163, 175, 255), &st, ts(&frame_tf), None);
            }
        }
        let st = Stroke { width: (1.0 / scale) as f32, ..Default::default() };
        px.stroke_path(&path, &paint(59, 130, 246, 160), &st, ts(&frame_tf), None);
        if opts.labels {
            // Label at the frame's top-left corner, kept inside the image.
            let (x, y) = frame_tf.apply(0.0, 0.0);
            let x = (x as f32 + 4.0).clamp(2.0, w as f32 - 40.0);
            let y = (y as f32 + 4.0).clamp(2.0, h as f32 - 24.0);
            draw_number(&mut px, x, y, i + 1);
        }
    }

    if opts.guides {
        let thin = Stroke { width: 1.0, ..Default::default() };
        let mut dashed = thin.clone();
        dashed.dash = tiny_skia::StrokeDash::new(vec![4.0, 3.0], 0.0);
        let red = paint(220, 38, 38, 150);
        let trim_rects: Vec<Rect> = if let Some(g) = cover {
            vec![g.trim()]
        } else {
            vec![Rect::new(0.0, 0.0, cw, ch)]
        };
        for r in trim_rects {
            if let Some(p) = rect_path(&r) {
                // stroke in canvas space to keep 1px lines
                let p = p.transform(tf);
                if let Some(p) = p {
                    px.stroke_path(&p, &red, &thin, Transform::identity(), None);
                }
            }
        }
        let mut pb = PathBuilder::new();
        if let Some(g) = cover {
            for x in [g.spine.x, g.spine.right(), g.back.x, g.front.right()] {
                pb.move_to(x as f32, 0.0);
                pb.line_to(x as f32, ch as f32);
            }
        } else {
            pb.move_to(project.format.width as f32, 0.0);
            pb.line_to(project.format.width as f32, ch as f32);
        }
        if let Some(p) = pb.finish().and_then(|p| p.transform(tf)) {
            px.stroke_path(&p, &paint(107, 114, 128, 200), &dashed, Transform::identity(), None);
        }
    }

    px.encode_png().map_err(|e| Error::msg(format!("png: {e}")))
}

struct Outline {
    pb: PathBuilder,
    k: f32,
    x: f32,
    y: f32,
}

impl ttf_parser::OutlineBuilder for Outline {
    fn move_to(&mut self, x: f32, y: f32) {
        self.pb.move_to(self.x + x * self.k, self.y - y * self.k);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.pb.line_to(self.x + x * self.k, self.y - y * self.k);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        self.pb.quad_to(self.x + x1 * self.k, self.y - y1 * self.k, self.x + x * self.k, self.y - y * self.k);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        self.pb.cubic_to(
            self.x + x1 * self.k,
            self.y - y1 * self.k,
            self.x + x2 * self.k,
            self.y - y2 * self.k,
            self.x + x * self.k,
            self.y - y * self.k,
        );
    }
    fn close(&mut self) {
        self.pb.close();
    }
}

/// Fill text glyph outlines (frame-local coordinates mapped by `frame_tf`).
fn draw_text(px: &mut Pixmap, t: &TextContent, f: &Frame, frame_tf: &Affine) {
    let index = text::font_index(&t.font, t.bold, t.italic);
    let m = text::metrics(index);
    let face = text::face(index);
    let k = (t.size / m.units_per_em) as f32;
    let mut sink = Outline { pb: PathBuilder::new(), k, x: 0.0, y: 0.0 };
    for line in text::layout(t, f.w) {
        let mut pen = line.x as f32;
        for c in line.text.chars() {
            let g = m.glyph(c);
            sink.x = pen;
            sink.y = line.baseline as f32;
            face.outline_glyph(ttf_parser::GlyphId(g), &mut sink);
            pen += m.advance(g) as f32 * k;
        }
    }
    let (r, g, b) = hex(&t.color).unwrap_or((0, 0, 0));
    if let Some(path) = sink.pb.finish() {
        px.fill_path(&path, &paint(r, g, b, 255), FillRule::Winding, ts(frame_tf), None);
    }
}

/// 3×5 bitmap digits.
const DIGITS: [[u8; 5]; 10] = [
    [0b111, 0b101, 0b101, 0b101, 0b111],
    [0b010, 0b110, 0b010, 0b010, 0b111],
    [0b111, 0b001, 0b111, 0b100, 0b111],
    [0b111, 0b001, 0b111, 0b001, 0b111],
    [0b101, 0b101, 0b111, 0b001, 0b001],
    [0b111, 0b100, 0b111, 0b001, 0b111],
    [0b111, 0b100, 0b111, 0b101, 0b111],
    [0b111, 0b001, 0b010, 0b010, 0b010],
    [0b111, 0b101, 0b111, 0b101, 0b111],
    [0b111, 0b101, 0b111, 0b001, 0b111],
];

fn draw_number(px: &mut Pixmap, x: f32, y: f32, n: usize) {
    let s = n.to_string();
    let cell = 3.0f32;
    let w = s.len() as f32 * 4.0 * cell + cell;
    let h = 7.0 * cell;
    if let Some(r) = tiny_skia::Rect::from_xywh(x, y, w, h) {
        px.fill_rect(r, &paint(17, 24, 39, 220), Transform::identity(), None);
    }
    let white = paint(255, 255, 255, 255);
    for (ci, ch) in s.bytes().enumerate() {
        let d = (ch - b'0') as usize;
        for (row, bits) in DIGITS[d].iter().enumerate() {
            for col in 0..3 {
                if bits & (0b100 >> col) != 0 {
                    let rx = x + cell + (ci as f32 * 4.0 + col as f32) * cell;
                    let ry = y + cell + row as f32 * cell;
                    if let Some(r) = tiny_skia::Rect::from_xywh(rx, ry, cell, cell) {
                        px.fill_rect(r, &white, Transform::identity(), None);
                    }
                }
            }
        }
    }
}

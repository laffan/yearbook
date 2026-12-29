//! Editing operations. Every change to a project - from the UI or from an
//! AI agent - is expressed as an `Op`, which keeps the two in lock-step and
//! makes changes easy to log, replay and undo.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{Error, Result};
use crate::geom::Rect;
use crate::ids::new_id;
use crate::layout::{self, page_bleed, page_trim, Side};
use crate::text;
use crate::model::*;
use crate::templates::{self, Scope};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TemplateSide {
    Left,
    Right,
    /// The whole spread (or the whole cover).
    Spread,
    /// Cover only: back panel (same as `left`).
    Back,
    /// Cover only: front panel (same as `right`).
    Front,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Arrange {
    Front,
    Back,
    Forward,
    Backward,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Op {
    /// Insert a two-page spread. Position: `index` in the spread list, or
    /// right after spread `after`; defaults to the end of the book (before
    /// the final single page). Optionally lay it out with a spread template
    /// or separate left/right page templates and fill it with photos.
    AddSpread {
        #[serde(default)]
        index: Option<usize>,
        #[serde(default)]
        after: Option<String>,
        #[serde(default)]
        spread_template: Option<String>,
        #[serde(default)]
        left_template: Option<String>,
        #[serde(default)]
        right_template: Option<String>,
        #[serde(default)]
        photo_ids: Option<Vec<String>>,
    },
    DuplicateSpread { spread_id: String },
    DeleteSpread { spread_id: String },
    MoveSpread { spread_id: String, index: usize },
    /// Replace the frames on one side (or the whole spread) with a
    /// template's slots. Photos already on that side are carried over in
    /// reading order unless `photo_ids` is given.
    ApplyTemplate {
        spread_id: String,
        side: TemplateSide,
        template_id: String,
        #[serde(default)]
        photo_ids: Option<Vec<String>>,
    },
    AddFrame {
        spread_id: String,
        x: f64,
        y: f64,
        w: f64,
        h: f64,
        #[serde(default)]
        rotation: Option<f64>,
        #[serde(default)]
        photo_id: Option<String>,
    },
    UpdateFrame {
        frame_id: String,
        #[serde(default)]
        x: Option<f64>,
        #[serde(default)]
        y: Option<f64>,
        #[serde(default)]
        w: Option<f64>,
        #[serde(default)]
        h: Option<f64>,
        #[serde(default)]
        rotation: Option<f64>,
        #[serde(default)]
        crop: Option<Crop>,
    },
    PlacePhoto { frame_id: String, photo_id: String },
    /// Add a text box. Unset style fields use the defaults (Lato 24 pt,
    /// centred, dark grey).
    AddText {
        spread_id: String,
        x: f64,
        y: f64,
        w: f64,
        h: f64,
        text: String,
        #[serde(default)]
        rotation: Option<f64>,
        #[serde(default)]
        font: Option<String>,
        #[serde(default)]
        bold: Option<bool>,
        #[serde(default)]
        italic: Option<bool>,
        #[serde(default)]
        size: Option<f64>,
        #[serde(default)]
        color: Option<String>,
        #[serde(default)]
        align: Option<TextAlign>,
        #[serde(default)]
        line_height: Option<f64>,
    },
    /// Change the text or style of a text box (only given fields change).
    UpdateText {
        frame_id: String,
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        font: Option<String>,
        #[serde(default)]
        bold: Option<bool>,
        #[serde(default)]
        italic: Option<bool>,
        #[serde(default)]
        size: Option<f64>,
        #[serde(default)]
        color: Option<String>,
        #[serde(default)]
        align: Option<TextAlign>,
        #[serde(default)]
        line_height: Option<f64>,
    },
    /// Move one interior page (1-based `from`) so it becomes page `to`.
    /// Following pages shift and swap sides; full-bleed frames are adjusted
    /// to bleed on the new outside edge.
    MovePage { from: usize, to: usize },
    SwapPhotos { a: String, b: String },
    ClearFrame { frame_id: String },
    DeleteFrame { frame_id: String },
    /// Copy a frame, with its photo and crop or its text, a little lower and
    /// to the right on the same spread.
    DuplicateFrame { frame_id: String },
    ArrangeFrame { frame_id: String, to: Arrange },
    /// Set the background of a whole spread, or of one page with `side`.
    SetBackground {
        spread_id: String,
        #[serde(default)]
        color: Option<String>,
        #[serde(default)]
        side: Option<Side>,
    },
    AddPhotos { photo_ids: Vec<String> },
    /// Remove photos from the project tray (and from any frames).
    RemovePhotos { photo_ids: Vec<String> },
    Rename { name: String },
    SetExport {
        #[serde(default)]
        diy: Option<DiySettings>,
        #[serde(default)]
        blurb: Option<BlurbSettings>,
    },
    SetBlurbOptions {
        #[serde(default)]
        cover: Option<CoverKind>,
        #[serde(default)]
        paper: Option<String>,
    },
    SetBleed { bleed: f64 },
    SetLayoutPrefs { margin: f64, gap: f64 },
    /// DIY projects: add or remove the separate wrap-around cover.
    SetCover { enabled: bool },
    /// Fill empty frames with unused photos (tray order, or `photo_ids`),
    /// preferring photos whose aspect ratio matches the frame.
    AutoFill {
        #[serde(default)]
        spread_ids: Option<Vec<String>>,
        #[serde(default)]
        photo_ids: Option<Vec<String>>,
    },
}

/// Apply operations in order. On error the project may be partially
/// modified; callers apply to a clone and commit only on success.
pub fn apply_all(project: &mut Project, lib: &Library, ops: &[Op]) -> Result<Vec<Value>> {
    let mut results = Vec::with_capacity(ops.len());
    for op in ops {
        results.push(apply(project, lib, op)?);
    }
    layout::reflow_cover(project);
    Ok(results)
}

pub fn apply(p: &mut Project, lib: &Library, op: &Op) -> Result<Value> {
    match op {
        Op::AddSpread { index, after, spread_template, left_template, right_template, photo_ids } => {
            let n = p.spreads.len();
            if n < 2 {
                return Err(Error::invalid("a book needs at least two spreads"));
            }
            let mut at = match (index, after) {
                (Some(i), _) => *i,
                (None, Some(a)) => position(p, a)? + 1,
                (None, None) => n - 1,
            };
            at = at.clamp(1, n - 1);
            let id = new_id("s");
            p.spreads.insert(at, Spread::new(id.clone()));
            let mut frame_ids = vec![];
            if let Some(t) = spread_template {
                frame_ids.extend(apply_template(p, &id, TemplateSide::Spread, t, Some(vec![]))?);
            } else {
                if let Some(t) = left_template {
                    frame_ids.extend(apply_template(p, &id, TemplateSide::Left, t, Some(vec![]))?);
                }
                if let Some(t) = right_template {
                    frame_ids.extend(apply_template(p, &id, TemplateSide::Right, t, Some(vec![]))?);
                }
            }
            if let Some(ids) = photo_ids {
                fill_frames(p, lib, &frame_ids, ids)?;
            }
            layout::reflow_cover(p);
            Ok(json!({ "spreadId": id, "index": at, "frameIds": frame_ids }))
        }
        Op::DuplicateSpread { spread_id } => {
            if p.is_cover(spread_id) {
                return Err(Error::invalid("the cover cannot be duplicated"));
            }
            let i = position(p, spread_id)?;
            let mut copy = p.spreads[i].clone();
            copy.id = new_id("s");
            for f in copy.frames.iter_mut() {
                f.id = new_id("f");
            }
            let n = p.spreads.len();
            let at = (i + 1).clamp(1, n - 1);
            let id = copy.id.clone();
            p.spreads.insert(at, copy);
            layout::reflow_cover(p);
            Ok(json!({ "spreadId": id, "index": at }))
        }
        Op::DeleteSpread { spread_id } => {
            let i = position(p, spread_id)?;
            let n = p.spreads.len();
            if i == 0 || i == n - 1 {
                return Err(Error::invalid(
                    "the first and last spreads hold the book's single first and last pages; clear them instead",
                ));
            }
            p.spreads.remove(i);
            layout::reflow_cover(p);
            Ok(json!({ "deleted": spread_id }))
        }
        Op::MoveSpread { spread_id, index } => {
            let i = position(p, spread_id)?;
            let n = p.spreads.len();
            if i == 0 || i == n - 1 {
                return Err(Error::invalid("the first and last spreads cannot be moved"));
            }
            if n < 3 {
                return Ok(json!({}));
            }
            let s = p.spreads.remove(i);
            let to = (*index).clamp(1, n - 2);
            p.spreads.insert(to, s);
            Ok(json!({ "index": to }))
        }
        Op::ApplyTemplate { spread_id, side, template_id, photo_ids } => {
            let ids = apply_template(p, spread_id, *side, template_id, None)?;
            if let Some(photos) = photo_ids {
                for id in &ids {
                    if let Some(f) = p.frame_mut(id) {
                        f.photo_id = None;
                    }
                }
                fill_frames(p, lib, &ids, photos)?;
            }
            Ok(json!({ "frameIds": ids }))
        }
        Op::AddFrame { spread_id, x, y, w, h, rotation, photo_id } => {
            if let Some(pid) = photo_id {
                ensure_photo(p, lib, pid)?;
            }
            let spread = p.spread_mut(spread_id).ok_or_else(|| Error::not_found("spread", spread_id))?;
            let id = new_id("f");
            spread.frames.push(Frame {
                id: id.clone(),
                x: *x,
                y: *y,
                w: w.max(1.0),
                h: h.max(1.0),
                rotation: rotation.unwrap_or(0.0),
                photo_id: photo_id.clone(),
                crop: Crop::reset(),
                text: None,
            });
            Ok(json!({ "frameId": id }))
        }
        Op::UpdateFrame { frame_id, x, y, w, h, rotation, crop } => {
            let f = p.frame_mut(frame_id).ok_or_else(|| Error::not_found("frame", frame_id))?;
            if let Some(v) = x {
                f.x = *v;
            }
            if let Some(v) = y {
                f.y = *v;
            }
            if let Some(v) = w {
                f.w = v.max(1.0);
            }
            if let Some(v) = h {
                f.h = v.max(1.0);
            }
            if let Some(v) = rotation {
                f.rotation = normalize_deg(*v);
            }
            if let Some(c) = crop {
                f.crop = Crop {
                    zoom: c.zoom.clamp(0.05, 20.0),
                    x: c.x,
                    y: c.y,
                    rotation: normalize_deg(c.rotation),
                };
            }
            Ok(json!({}))
        }
        Op::PlacePhoto { frame_id, photo_id } => {
            ensure_photo(p, lib, photo_id)?;
            let f = p.frame_mut(frame_id).ok_or_else(|| Error::not_found("frame", frame_id))?;
            if f.is_text() {
                return Err(Error::invalid("that frame is a text box"));
            }
            f.photo_id = Some(photo_id.clone());
            f.crop = Crop::reset();
            Ok(json!({}))
        }
        Op::AddText { spread_id, x, y, w, h, text, rotation, font, bold, italic, size, color, align, line_height } => {
            let mut content = TextContent { text: text.clone(), ..Default::default() };
            apply_text_style(&mut content, font, bold, italic, size, color, align, line_height)?;
            let spread = p.spread_mut(spread_id).ok_or_else(|| Error::not_found("spread", spread_id))?;
            let id = new_id("f");
            spread.frames.push(Frame {
                id: id.clone(),
                x: *x,
                y: *y,
                w: w.max(4.0),
                h: h.max(4.0),
                rotation: normalize_deg(rotation.unwrap_or(0.0)),
                photo_id: None,
                crop: Crop::reset(),
                text: Some(content),
            });
            Ok(json!({ "frameId": id }))
        }
        Op::UpdateText { frame_id, text, font, bold, italic, size, color, align, line_height } => {
            let f = p.frame_mut(frame_id).ok_or_else(|| Error::not_found("frame", frame_id))?;
            let content = f.text.as_mut().ok_or_else(|| Error::invalid("that frame is not a text box"))?;
            if let Some(t) = text {
                content.text = t.clone();
            }
            apply_text_style(content, font, bold, italic, size, color, align, line_height)?;
            Ok(json!({}))
        }
        Op::MovePage { from, to } => {
            move_page(p, *from, *to)?;
            Ok(json!({}))
        }
        Op::SwapPhotos { a, b } => {
            for id in [a, b] {
                if p.frame(id).map(|(_, f)| f.is_text()).unwrap_or(false) {
                    return Err(Error::invalid("text boxes have no photo to swap"));
                }
            }
            let pa = p.frame(a).ok_or_else(|| Error::not_found("frame", a))?.1.photo_id.clone();
            let pb = p.frame(b).ok_or_else(|| Error::not_found("frame", b))?.1.photo_id.clone();
            for (id, photo) in [(a, pb), (b, pa)] {
                let f = p.frame_mut(id).unwrap();
                f.photo_id = photo;
                f.crop = Crop::reset();
            }
            Ok(json!({}))
        }
        Op::ClearFrame { frame_id } => {
            let f = p.frame_mut(frame_id).ok_or_else(|| Error::not_found("frame", frame_id))?;
            f.photo_id = None;
            f.crop = Crop::reset();
            Ok(json!({}))
        }
        Op::DeleteFrame { frame_id } => {
            for s in p.all_spreads_mut() {
                if let Some(i) = s.frames.iter().position(|f| &f.id == frame_id) {
                    s.frames.remove(i);
                    return Ok(json!({}));
                }
            }
            Err(Error::not_found("frame", frame_id))
        }
        Op::DuplicateFrame { frame_id } => {
            for s in p.all_spreads_mut() {
                if let Some(i) = s.frames.iter().position(|f| &f.id == frame_id) {
                    let mut copy = s.frames[i].clone();
                    copy.id = new_id("f");
                    copy.x += 18.0;
                    copy.y += 18.0;
                    let id = copy.id.clone();
                    s.frames.push(copy);
                    return Ok(json!({ "frameId": id }));
                }
            }
            Err(Error::not_found("frame", frame_id))
        }
        Op::ArrangeFrame { frame_id, to } => {
            for s in p.all_spreads_mut() {
                if let Some(i) = s.frames.iter().position(|f| &f.id == frame_id) {
                    let n = s.frames.len();
                    let f = s.frames.remove(i);
                    let j = match to {
                        Arrange::Front => n - 1,
                        Arrange::Back => 0,
                        Arrange::Forward => (i + 1).min(n - 1),
                        Arrange::Backward => i.saturating_sub(1),
                    };
                    s.frames.insert(j, f);
                    return Ok(json!({}));
                }
            }
            Err(Error::not_found("frame", frame_id))
        }
        Op::SetBackground { spread_id, color, side } => {
            if let Some(c) = color {
                if !is_hex_color(c) {
                    return Err(Error::invalid(format!("colour must look like #rrggbb: {c}")));
                }
            }
            let is_cover = p.is_cover(spread_id);
            let s = p.spread_mut(spread_id).ok_or_else(|| Error::not_found("spread", spread_id))?;
            match side {
                Some(_) if is_cover => return Err(Error::invalid("the cover has a single background")),
                Some(Side::Left) => s.background_left = color.clone(),
                Some(Side::Right) => s.background_right = color.clone(),
                None => {
                    s.background = color.clone();
                    s.background_left = None;
                    s.background_right = None;
                }
            }
            Ok(json!({}))
        }
        Op::AddPhotos { photo_ids } => {
            let mut added = 0;
            for id in photo_ids {
                if lib.photo(id).is_none() {
                    return Err(Error::not_found("photo", id));
                }
                if !p.photo_ids.contains(id) {
                    p.photo_ids.push(id.clone());
                    added += 1;
                }
            }
            Ok(json!({ "added": added }))
        }
        Op::RemovePhotos { photo_ids } => {
            p.photo_ids.retain(|id| !photo_ids.contains(id));
            for s in p.all_spreads_mut() {
                for f in s.frames.iter_mut() {
                    if f.photo_id.as_ref().map(|id| photo_ids.contains(id)).unwrap_or(false) {
                        f.photo_id = None;
                        f.crop = Crop::reset();
                    }
                }
            }
            Ok(json!({}))
        }
        Op::Rename { name } => {
            let n = name.trim();
            if n.is_empty() {
                return Err(Error::invalid("name cannot be empty"));
            }
            p.name = n.to_string();
            Ok(json!({}))
        }
        Op::SetExport { diy, blurb } => {
            if let Some(d) = diy {
                let mut d = d.clone();
                d.sheets_per_signature = d.sheets_per_signature.clamp(1, 32);
                d.dpi = d.dpi.clamp(72, 1200);
                d.jpeg_quality = d.jpeg_quality.clamp(40, 100);
                d.spine_width = d.spine_width.clamp(0.0, 300.0);
                p.export.diy = d;
            }
            if let Some(b) = blurb {
                let mut b = b.clone();
                b.dpi = b.dpi.clamp(150, 600);
                b.jpeg_quality = b.jpeg_quality.clamp(60, 100);
                p.export.blurb = b;
            }
            layout::reflow_cover(p);
            Ok(json!({}))
        }
        Op::SetBlurbOptions { cover, paper } => {
            let b = p
                .format
                .blurb
                .as_mut()
                .ok_or_else(|| Error::invalid("this is not a Blurb book"))?;
            let product = crate::blurb::product(&b.product)
                .ok_or_else(|| Error::not_found("blurb product", &b.product))?;
            if let Some(c) = cover {
                if !product.covers.contains(c) {
                    return Err(Error::invalid(format!("{} does not offer that cover", product.name)));
                }
                b.cover = *c;
            }
            if let Some(pa) = paper {
                if !product.papers.contains(&pa.as_str()) {
                    return Err(Error::invalid(format!("{} does not offer paper {pa}", product.name)));
                }
                b.paper = pa.clone();
            }
            layout::reflow_cover(p);
            Ok(json!({}))
        }
        Op::SetBleed { bleed } => {
            if p.format.target == Target::Blurb {
                return Err(Error::invalid("Blurb bleed is fixed at 0.125 in"));
            }
            p.format.bleed = bleed.clamp(0.0, 72.0);
            Ok(json!({}))
        }
        Op::SetLayoutPrefs { margin, gap } => {
            p.layout = LayoutPrefs { margin: margin.clamp(0.0, 288.0), gap: gap.clamp(0.0, 144.0) };
            Ok(json!({}))
        }
        Op::SetCover { enabled } => {
            if p.format.target == Target::Blurb {
                return Err(Error::invalid("Blurb books always have a cover"));
            }
            if *enabled && p.cover.is_none() {
                p.cover = Some(Spread::new(new_id("s")));
                p.cover_basis = None;
            } else if !*enabled {
                p.cover = None;
                p.cover_basis = None;
            }
            layout::reflow_cover(p);
            Ok(json!({ "coverId": p.cover.as_ref().map(|c| c.id.clone()) }))
        }
        Op::AutoFill { spread_ids, photo_ids } => {
            let used = p.used_photo_ids();
            let mut pool: Vec<String> = photo_ids
                .clone()
                .unwrap_or_else(|| p.photo_ids.clone())
                .into_iter()
                .filter(|id| !used.contains(id) && lib.photo(id).is_some())
                .collect();
            let targets: Vec<(String, f64)> = p
                .all_spreads()
                .filter(|s| spread_ids.as_ref().map(|ids| ids.contains(&s.id)).unwrap_or(true))
                .flat_map(|s| s.frames.iter())
                .filter(|f| f.is_empty_slot())
                .map(|f| (f.id.clone(), f.w / f.h))
                .collect();
            let mut filled = 0;
            for (fid, aspect) in targets {
                if pool.is_empty() {
                    break;
                }
                let look = pool.len().min(4);
                let best = (0..look)
                    .min_by(|&i, &j| {
                        let ai = lib.photo(&pool[i]).map(|ph| ph.aspect()).unwrap_or(1.0);
                        let aj = lib.photo(&pool[j]).map(|ph| ph.aspect()).unwrap_or(1.0);
                        let di = (ai / aspect).ln().abs() + i as f64 * 0.05;
                        let dj = (aj / aspect).ln().abs() + j as f64 * 0.05;
                        di.partial_cmp(&dj).unwrap()
                    })
                    .unwrap();
                let pid = pool.remove(best);
                ensure_photo(p, lib, &pid)?;
                if let Some(f) = p.frame_mut(&fid) {
                    f.photo_id = Some(pid);
                    f.crop = Crop::reset();
                    filled += 1;
                }
            }
            Ok(json!({ "filled": filled }))
        }
    }
}

fn position(p: &Project, spread_id: &str) -> Result<usize> {
    p.spreads
        .iter()
        .position(|s| s.id == spread_id)
        .ok_or_else(|| Error::not_found("spread", spread_id))
}

fn ensure_photo(p: &mut Project, lib: &Library, photo_id: &str) -> Result<()> {
    if lib.photo(photo_id).is_none() {
        return Err(Error::not_found("photo", photo_id));
    }
    if !p.photo_ids.iter().any(|id| id == photo_id) {
        p.photo_ids.push(photo_id.to_string());
    }
    Ok(())
}

fn fill_frames(p: &mut Project, lib: &Library, frame_ids: &[String], photos: &[String]) -> Result<()> {
    for (fid, pid) in frame_ids.iter().zip(photos.iter()) {
        ensure_photo(p, lib, pid)?;
        if let Some(f) = p.frame_mut(fid) {
            f.photo_id = Some(pid.clone());
            f.crop = Crop::reset();
        }
    }
    Ok(())
}

fn normalize_deg(d: f64) -> f64 {
    let mut v = d % 360.0;
    if v > 180.0 {
        v -= 360.0;
    }
    if v <= -180.0 {
        v += 360.0;
    }
    v
}

pub fn is_hex_color(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit())
}

/// Trim and bleed boxes a template should fill for the given target.
pub fn template_boxes(p: &Project, spread_id: &str, side: TemplateSide, scope: Scope) -> Result<(Rect, Rect)> {
    if p.is_cover(spread_id) {
        let g = layout::cover_geometry(p).ok_or_else(|| Error::invalid("this book has no cover"))?;
        let b = g.bleed;
        return Ok(match (scope, side) {
            (Scope::Spread, _) | (_, TemplateSide::Spread) => (g.trim(), g.bleed_rect()),
            (_, TemplateSide::Left | TemplateSide::Back) => {
                let r = g.back;
                (r, r.outset(b + g.flap, b, 0.0, b))
            }
            (_, TemplateSide::Right | TemplateSide::Front) => {
                let r = g.front;
                (r, r.outset(0.0, b, b + g.flap, b))
            }
        });
    }
    let f = &p.format;
    Ok(match (scope, side) {
        (Scope::Spread, _) | (_, TemplateSide::Spread) => {
            let r = Rect::new(0.0, 0.0, layout::spread_width(f), f.height);
            (r, r.outset(f.bleed, f.bleed, f.bleed, f.bleed))
        }
        (_, TemplateSide::Left | TemplateSide::Back) => (page_trim(f, Side::Left), page_bleed(f, Side::Left)),
        (_, TemplateSide::Right | TemplateSide::Front) => {
            (page_trim(f, Side::Right), page_bleed(f, Side::Right))
        }
    })
}

/// Replace frames on `side` with the template's slots and return the new
/// frame ids. `carry`: `None` keeps existing photos (reading order),
/// `Some(list)` starts the new frames empty.
fn apply_template(
    p: &mut Project,
    spread_id: &str,
    side: TemplateSide,
    template_id: &str,
    carry: Option<Vec<String>>,
) -> Result<Vec<String>> {
    let def = templates::find(template_id).ok_or_else(|| Error::not_found("template", template_id))?;
    let side = if def.scope == Scope::Spread { TemplateSide::Spread } else { side };
    if side == TemplateSide::Spread && def.scope == Scope::Page {
        return Err(Error::invalid(format!(
            "{template_id} is a page template; apply it to the left or right page"
        )));
    }
    let (trim, bleed) = template_boxes(p, spread_id, side, def.scope)?;
    let rects = templates::resolve_in(def, trim, bleed, &p.layout);
    // Frames whose centre falls in this x-range are replaced.
    let range: (f64, f64) = if side == TemplateSide::Spread {
        (f64::NEG_INFINITY, f64::INFINITY)
    } else if p.is_cover(spread_id) {
        let g = layout::cover_geometry(p).ok_or_else(|| Error::invalid("this book has no cover"))?;
        match side {
            TemplateSide::Left | TemplateSide::Back => (f64::NEG_INFINITY, g.spine.x),
            _ => (g.spine.right(), f64::INFINITY),
        }
    } else {
        let gutter = p.format.width;
        match side {
            TemplateSide::Left | TemplateSide::Back => (f64::NEG_INFINITY, gutter),
            _ => (gutter, f64::INFINITY),
        }
    };
    let spread = p.spread_mut(spread_id).ok_or_else(|| Error::not_found("spread", spread_id))?;
    // Text boxes are kept: templates only lay out photos.
    let in_region = |f: &Frame| {
        let cx = f.x + f.w / 2.0;
        !f.is_text() && cx >= range.0 && cx < range.1
    };
    let mut removed: Vec<Frame> = vec![];
    spread.frames.retain(|f| {
        if in_region(f) {
            removed.push(f.clone());
            false
        } else {
            true
        }
    });
    removed.sort_by(|a, b| {
        (a.y.round(), a.x.round()).partial_cmp(&(b.y.round(), b.x.round())).unwrap()
    });
    let mut carried: Vec<String> = match carry {
        Some(list) => list,
        None => removed.iter().filter_map(|f| f.photo_id.clone()).collect(),
    };
    carried.reverse();
    let mut ids = vec![];
    for r in rects {
        let id = new_id("f");
        spread.frames.push(Frame {
            id: id.clone(),
            x: r.x,
            y: r.y,
            w: r.w,
            h: r.h,
            rotation: 0.0,
            photo_id: carried.pop(),
            crop: Crop::reset(),
            text: None,
        });
        ids.push(id);
    }
    Ok(ids)
}

#[allow(clippy::too_many_arguments)]
fn apply_text_style(
    t: &mut TextContent,
    font: &Option<String>,
    bold: &Option<bool>,
    italic: &Option<bool>,
    size: &Option<f64>,
    color: &Option<String>,
    align: &Option<TextAlign>,
    line_height: &Option<f64>,
) -> Result<()> {
    if let Some(f) = font {
        if !text::family_exists(f) {
            let ids: Vec<&str> = text::FAMILIES.iter().map(|f| f.id).collect();
            return Err(Error::invalid(format!("unknown font {f}; available: {}", ids.join(", "))));
        }
        t.font = f.clone();
    }
    if let Some(c) = color {
        if !is_hex_color(c) {
            return Err(Error::invalid(format!("colour must look like #rrggbb: {c}")));
        }
        t.color = c.clone();
    }
    if let Some(v) = bold {
        t.bold = *v;
    }
    if let Some(v) = italic {
        t.italic = *v;
    }
    if let Some(v) = size {
        t.size = v.clamp(2.0, 600.0);
    }
    if let Some(v) = align {
        t.align = *v;
    }
    if let Some(v) = line_height {
        t.line_height = v.clamp(0.5, 4.0);
    }
    Ok(())
}

/// See `Op::MovePage`.
fn move_page(p: &mut Project, from: usize, to: usize) -> Result<()> {
    let pages = layout::pages(p);
    let n = pages.len();
    if from == 0 || from > n || to == 0 || to > n {
        return Err(Error::invalid(format!("pages are numbered 1..={n}")));
    }
    if from == to {
        return Ok(());
    }
    let w = p.format.width;
    let bleed = p.format.bleed;
    struct PageContent {
        frames: Vec<Frame>,
        background: Option<String>,
        was_left: bool,
    }
    // Take each page's frames out of its spread (frames belong to the page
    // holding their centre), in page-local coordinates.
    let mut contents: Vec<PageContent> = Vec::with_capacity(n);
    for pg in &pages {
        let left = pg.side == Side::Left;
        let spread = &mut p.spreads[pg.spread_index];
        let background = spread.page_background(left).cloned();
        let mut frames = vec![];
        spread.frames.retain(|f| {
            let on_left = f.x + f.w / 2.0 < w;
            if on_left == left {
                let mut f = f.clone();
                if !left {
                    f.x -= w;
                }
                frames.push(f);
                false
            } else {
                true
            }
        });
        contents.push(PageContent { frames, background, was_left: left });
    }
    let moved = contents.remove(from - 1);
    contents.insert(to - 1, moved);
    // Reset backgrounds; they are reassigned per page below.
    for s in p.spreads.iter_mut() {
        s.background_left = None;
        s.background_right = None;
    }
    let mut bgs: Vec<[Option<String>; 2]> = vec![[None, None]; p.spreads.len()];
    for (i, mut pc) in contents.into_iter().enumerate() {
        let number = i + 1;
        let left = number % 2 == 0;
        let spread_index = number / 2;
        for f in pc.frames.iter_mut() {
            if pc.was_left != left && !f.is_text() && f.rotation.abs() < 0.01 {
                let (l, r) = (f.x, f.x + f.w);
                let (nl, nr) = if pc.was_left {
                    // left -> right: old outside edge becomes the gutter
                    (if l < 0.0 { 0.0 } else { l }, if r >= w - 0.5 { w + bleed } else { r })
                } else {
                    (if l <= 0.5 { -bleed } else { l }, if r > w { w } else { r })
                };
                f.x = nl;
                f.w = (nr - nl).max(1.0);
            }
            if !left {
                f.x += w;
            }
        }
        let spread = &mut p.spreads[spread_index];
        spread.frames.extend(pc.frames);
        bgs[spread_index][if left { 0 } else { 1 }] = pc.background;
    }
    // Express backgrounds as a spread colour plus per-page overrides.
    let count = p.spreads.len();
    for (i, s) in p.spreads.iter_mut().enumerate() {
        let sides = layout::active_sides(count, i);
        let [l, r] = std::mem::take(&mut bgs[i]);
        let has_l = sides.contains(&Side::Left);
        let has_r = sides.contains(&Side::Right);
        match (has_l, has_r) {
            (true, true) if l == r => s.background = l,
            (true, true) => {
                s.background = None;
                s.background_left = l;
                s.background_right = r;
            }
            (true, false) => s.background = l,
            (false, true) => s.background = r,
            _ => {}
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Project creation
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewProject {
    pub name: String,
    pub target: Target,
    /// Blurb product id (Blurb target).
    #[serde(default)]
    pub product: Option<String>,
    #[serde(default)]
    pub cover: Option<CoverKind>,
    #[serde(default)]
    pub paper: Option<String>,
    /// DIY trim size in points.
    #[serde(default)]
    pub width: Option<f64>,
    #[serde(default)]
    pub height: Option<f64>,
    #[serde(default)]
    pub bleed: Option<f64>,
    /// Interior page count (rounded up to an even number).
    #[serde(default)]
    pub pages: Option<usize>,
    /// Pre-select an album: its photos are added to the project tray.
    #[serde(default)]
    pub album_id: Option<String>,
    #[serde(default)]
    pub photo_ids: Option<Vec<String>>,
    /// DIY: create a separate wrap-around cover.
    #[serde(default)]
    pub with_cover: Option<bool>,
}

pub fn new_project(req: &NewProject, lib: &Library) -> Result<Project> {
    let name = if req.name.trim().is_empty() { "Untitled book".to_string() } else { req.name.trim().to_string() };
    let (format, default_pages, cover) = match req.target {
        Target::Blurb => {
            let pid = req.product.as_deref().unwrap_or("standard_landscape");
            let product = crate::blurb::product(pid).ok_or_else(|| Error::not_found("blurb product", pid))?;
            let cover = req.cover.unwrap_or(product.covers[0]);
            if !product.covers.contains(&cover) {
                return Err(Error::invalid(format!("{} does not offer that cover type", product.name)));
            }
            let paper = req.paper.clone().unwrap_or_else(|| product.papers[0].to_string());
            if !product.papers.contains(&paper.as_str()) {
                return Err(Error::invalid(format!("{} does not offer paper {paper}", product.name)));
            }
            let limits = crate::blurb::page_limits(product, &paper, cover);
            (
                Format {
                    target: Target::Blurb,
                    width: product.trim_w,
                    height: product.trim_h,
                    bleed: crate::blurb::BLEED,
                    blurb: Some(BlurbOptions { product: pid.to_string(), cover, paper }),
                },
                limits.0.max(20),
                true,
            )
        }
        Target::Diy => {
            let w = req.width.unwrap_or(5.5 * 72.0);
            let h = req.height.unwrap_or(8.5 * 72.0);
            if !(36.0..=2000.0).contains(&w) || !(36.0..=2000.0).contains(&h) {
                return Err(Error::invalid("page size must be between 0.5 in and ~27 in"));
            }
            (
                Format { target: Target::Diy, width: w, height: h, bleed: req.bleed.unwrap_or(9.0).clamp(0.0, 72.0), blurb: None },
                16,
                req.with_cover.unwrap_or(false),
            )
        }
    };
    let pages = req.pages.unwrap_or(default_pages).clamp(2, 800);
    let pages = pages + pages % 2;
    let spread_count = pages / 2 + 1;
    let spreads = (0..spread_count).map(|_| Spread::new(new_id("s"))).collect();

    let mut photo_ids: Vec<String> = vec![];
    if let Some(aid) = &req.album_id {
        let album = lib.album(aid).ok_or_else(|| Error::not_found("album", aid))?;
        photo_ids.extend(album.photo_ids.iter().filter(|id| lib.photo(id).is_some()).cloned());
    }
    if let Some(ids) = &req.photo_ids {
        for id in ids {
            if lib.photo(id).is_some() && !photo_ids.contains(id) {
                photo_ids.push(id.clone());
            }
        }
    }
    let now = now_ms();
    let mut p = Project {
        id: new_id("pr"),
        name,
        version: PROJECT_VERSION,
        created_at: now,
        updated_at: now,
        revision: 0,
        format,
        photo_ids,
        spreads,
        cover: if cover { Some(Spread::new(new_id("s"))) } else { None },
        cover_basis: None,
        layout: LayoutPrefs::default(),
        export: ExportSettings::default(),
    };
    layout::reflow_cover(&mut p);
    Ok(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lib_with(n: usize) -> Library {
        let mut lib = Library::default();
        for i in 0..n {
            lib.photos.push(Photo {
                id: format!("ph_{i}"),
                filename: format!("IMG_{i:04}.jpg"),
                ext: "jpg".into(),
                width: if i % 2 == 0 { 3000 } else { 2000 },
                height: if i % 2 == 0 { 2000 } else { 3000 },
                bytes: 0,
                hash: format!("h{i}"),
                file_created: None,
                file_modified: None,
                taken_at: None,
                imported_at: 0,
                source_path: None,
            });
        }
        lib
    }

    fn diy(lib: &Library) -> Project {
        new_project(
            &NewProject {
                name: "Test".into(),
                target: Target::Diy,
                product: None,
                cover: None,
                paper: None,
                width: Some(432.0),
                height: Some(432.0),
                bleed: Some(9.0),
                pages: Some(8),
                album_id: None,
                photo_ids: Some(lib.photos.iter().map(|p| p.id.clone()).collect()),
                with_cover: None,
            },
            lib,
        )
        .unwrap()
    }

    #[test]
    fn new_project_has_single_first_and_last_pages() {
        let lib = lib_with(0);
        let p = diy(&lib);
        assert_eq!(p.spreads.len(), 5);
        assert_eq!(p.page_count(), 8);
    }

    #[test]
    fn spreads_insert_inside_the_book() {
        let lib = lib_with(0);
        let mut p = diy(&lib);
        let r = apply_all(&mut p, &lib, &[Op::AddSpread {
            index: Some(0),
            after: None,
            spread_template: None,
            left_template: Some("grid-4".into()),
            right_template: Some("full-bleed".into()),
            photo_ids: None,
        }])
        .unwrap();
        assert_eq!(r[0]["index"], 1);
        assert_eq!(p.spreads[1].frames.len(), 5);
        assert_eq!(p.page_count(), 10);
        let last = p.spreads.last().unwrap().id.clone();
        assert!(apply(&mut p, &lib, &Op::DeleteSpread { spread_id: last }).is_err());
    }

    #[test]
    fn template_carries_photos_and_autofill_uses_unused() {
        let lib = lib_with(6);
        let mut p = diy(&lib);
        let sid = p.spreads[1].id.clone();
        apply(&mut p, &lib, &Op::ApplyTemplate {
            spread_id: sid.clone(),
            side: TemplateSide::Left,
            template_id: "two-columns".into(),
            photo_ids: Some(vec!["ph_0".into(), "ph_1".into()]),
        })
        .unwrap();
        assert_eq!(p.used_photo_ids().len(), 2);
        // Re-layout keeps both photos.
        apply(&mut p, &lib, &Op::ApplyTemplate {
            spread_id: sid.clone(),
            side: TemplateSide::Left,
            template_id: "grid-4".into(),
            photo_ids: None,
        })
        .unwrap();
        assert_eq!(p.spreads[1].frames.len(), 4);
        assert_eq!(p.used_photo_ids().len(), 2);
        let r = apply(&mut p, &lib, &Op::AutoFill { spread_ids: None, photo_ids: None }).unwrap();
        assert_eq!(r["filled"], 2);
        assert_eq!(p.used_photo_ids().len(), 4);
    }

    #[test]
    fn clear_and_delete_release_photos() {
        let lib = lib_with(2);
        let mut p = diy(&lib);
        let sid = p.spreads[2].id.clone();
        let r = apply(&mut p, &lib, &Op::AddFrame {
            spread_id: sid,
            x: 10.0,
            y: 10.0,
            w: 100.0,
            h: 100.0,
            rotation: None,
            photo_id: Some("ph_1".into()),
        })
        .unwrap();
        let fid = r["frameId"].as_str().unwrap().to_string();
        assert!(p.used_photo_ids().contains("ph_1"));
        apply(&mut p, &lib, &Op::ClearFrame { frame_id: fid.clone() }).unwrap();
        assert!(p.used_photo_ids().is_empty());
        apply(&mut p, &lib, &Op::DeleteFrame { frame_id: fid }).unwrap();
        assert!(p.spreads[2].frames.is_empty());
    }

    #[test]
    fn duplicating_a_frame_copies_its_contents() {
        let lib = lib_with(1);
        let mut p = diy(&lib);
        let sid = p.spreads[2].id.clone();
        let r = apply(&mut p, &lib, &Op::AddFrame {
            spread_id: sid,
            x: 10.0,
            y: 20.0,
            w: 100.0,
            h: 80.0,
            rotation: Some(5.0),
            photo_id: Some("ph_0".into()),
        })
        .unwrap();
        let fid = r["frameId"].as_str().unwrap().to_string();
        p.frame_mut(&fid).unwrap().crop.zoom = 2.0;
        let r = apply(&mut p, &lib, &Op::DuplicateFrame { frame_id: fid.clone() }).unwrap();
        let copy = p.frame(r["frameId"].as_str().unwrap()).unwrap().1.clone();
        assert_ne!(copy.id, fid);
        assert_eq!((copy.x, copy.y, copy.w, copy.h, copy.rotation), (28.0, 38.0, 100.0, 80.0, 5.0));
        assert_eq!((copy.photo_id.as_deref(), copy.crop.zoom), (Some("ph_0"), 2.0));
        assert_eq!(p.spreads[2].frames.last().unwrap().id, copy.id, "on top of the original");
    }

    #[test]
    fn moving_a_page_keeps_content_and_reflows_bleed() {
        let lib = lib_with(3);
        let mut p = diy(&lib); // 8 pages: [_,1] [2,3] [4,5] [6,7] [8,_]
        let s1 = p.spreads[1].id.clone();
        // page 2 (left of spread 1): full bleed photo + text; page 3 grey bg
        apply_all(&mut p, &lib, &[
            Op::ApplyTemplate { spread_id: s1.clone(), side: TemplateSide::Left, template_id: "full-bleed".into(), photo_ids: Some(vec!["ph_0".into()]) },
            Op::AddText { spread_id: s1.clone(), x: 40.0, y: 40.0, w: 200.0, h: 40.0, text: "Hello".into(), rotation: None, font: None, bold: None, italic: None, size: None, color: None, align: None, line_height: None },
            Op::SetBackground { spread_id: s1.clone(), color: Some("#333333".into()), side: Some(Side::Right) },
        ])
        .unwrap();
        let w = p.format.width;
        let b = p.format.bleed;
        // Move page 2 to position 3: it becomes a right page, page 3 becomes page 2.
        apply(&mut p, &lib, &Op::MovePage { from: 2, to: 3 }).unwrap();
        let s = &p.spreads[1];
        let photo = s.frames.iter().find(|f| f.photo_id.is_some()).unwrap();
        assert!((photo.x - w).abs() < 1e-9, "starts at the gutter");
        assert!((photo.w - (w + b)).abs() < 1e-9, "bleeds off the new outside edge");
        let text = s.frames.iter().find(|f| f.is_text()).unwrap();
        assert!((text.x - (w + 40.0)).abs() < 1e-9);
        assert_eq!(s.background_left.as_deref(), Some("#333333"));
        assert_eq!(s.background_right, None);
        // and back again restores the original geometry
        apply(&mut p, &lib, &Op::MovePage { from: 3, to: 2 }).unwrap();
        let photo = p.spreads[1].frames.iter().find(|f| f.photo_id.is_some()).unwrap();
        assert!((photo.x + b).abs() < 1e-9 && (photo.w - (w + b)).abs() < 1e-9);
        assert_eq!(p.spreads[1].background_right.as_deref(), Some("#333333"));
        // moving page 1 to the end
        apply(&mut p, &lib, &Op::MovePage { from: 1, to: 8 }).unwrap();
        assert_eq!(p.page_count(), 8);
    }

    #[test]
    fn text_frames_survive_templates_and_reject_photos() {
        let lib = lib_with(2);
        let mut p = diy(&lib);
        let sid = p.spreads[2].id.clone();
        let r = apply(&mut p, &lib, &Op::AddText { spread_id: sid.clone(), x: 300.0, y: 40.0, w: 200.0, h: 40.0, text: "Title".into(), rotation: None, font: Some("caveat".into()), bold: Some(true), italic: None, size: Some(30.0), color: Some("#aa0000".into()), align: None, line_height: None }).unwrap();
        let fid = r["frameId"].as_str().unwrap().to_string();
        apply(&mut p, &lib, &Op::ApplyTemplate { spread_id: sid.clone(), side: TemplateSide::Right, template_id: "grid-4".into(), photo_ids: None }).unwrap();
        assert!(p.frame(&fid).is_some());
        assert!(apply(&mut p, &lib, &Op::PlacePhoto { frame_id: fid.clone(), photo_id: "ph_0".into() }).is_err());
        assert!(apply(&mut p, &lib, &Op::UpdateText { frame_id: fid.clone(), text: None, font: Some("comic-sans".into()), bold: None, italic: None, size: None, color: None, align: None, line_height: None }).is_err());
        apply(&mut p, &lib, &Op::AutoFill { spread_ids: None, photo_ids: None }).unwrap();
        assert!(p.frame(&fid).unwrap().1.photo_id.is_none());
    }

    #[test]
    fn ops_round_trip_as_json() {
        let v = serde_json::json!({"op": "placePhoto", "frameId": "f_1", "photoId": "ph_1"});
        let op: Op = serde_json::from_value(v).unwrap();
        assert!(matches!(op, Op::PlacePhoto { .. }));
    }
}

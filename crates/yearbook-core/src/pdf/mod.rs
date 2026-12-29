//! PDF export.
//!
//! * Blurb: `interior.pdf` (one page per book page, trim + bleed on the top,
//!   bottom and outside edge) and `cover.pdf` (one wrap-around page), both
//!   tagged PDF/X-3:2002 with an sRGB output intent.
//! * DIY: imposed signatures (folded, nested sheets) or single pages, with
//!   optional crop, bleed and fold marks, plus an optional wrap cover.
//!
//! Photos are cropped to the part visible on each page and resampled to the
//! requested resolution before being embedded as JPEG.

pub mod icc;
mod marks;

use std::path::{Path, PathBuf};

use std::collections::BTreeMap;

use pdf_writer::types::{CidFontType, FontFlags, OutputIntentSubtype, SystemInfo, TrappingStatus, UnicodeCmap};
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect as PRect, Ref, Str, TextStr};
use rayon::prelude::*;
use serde::Serialize;

use crate::error::{Error, Result};
use crate::geom::{Affine, Rect};
use crate::imaging;
use crate::layout::{self, Side};
use crate::model::*;
use crate::placement;
use crate::store::Store;
use crate::text;

pub type Progress<'a> = &'a (dyn Fn(f64, &str) + Sync);

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub files: Vec<String>,
    pub warnings: Vec<String>,
    pub pages: usize,
    pub sheets: usize,
    pub signatures: usize,
    pub blank_pages_added: usize,
}

/// A rectangular area of a spread rendered onto one PDF page or form.
struct Region<'a> {
    spread: &'a Spread,
    /// Area in spread coordinates (becomes the MediaBox / form BBox).
    media: Rect,
    /// Paper colour for this page (`#rrggbb`), if any.
    background: Option<String>,
    /// Human label for warnings ("page 3", "cover").
    label: String,
}

struct Rendered {
    content: Vec<u8>,
    images: Vec<(String, Ref)>,
    fonts: Vec<(String, Ref)>,
    w: f64,
    h: f64,
}

struct Prepared {
    jpeg: Vec<u8>,
    px_w: u32,
    px_h: u32,
    /// Unit square (PDF image space) → frame-local coordinates.
    unit_to_frame: Affine,
}

struct Writer {
    pdf: Pdf,
    next: i32,
    page_tree: Ref,
    pages: Vec<Ref>,
    icc: Ref,
    font: Ref,
    font_used: bool,
    /// Embedded text fonts: FONT_FILES index -> (font ref, used glyph -> char).
    text_fonts: BTreeMap<usize, (Ref, BTreeMap<u16, char>)>,
}

impl Writer {
    fn new(pdfx: bool) -> Writer {
        let mut pdf = Pdf::new();
        if pdfx {
            pdf.set_version(1, 3);
        }
        let mut w = Writer {
            pdf,
            next: 1,
            page_tree: Ref::new(1),
            pages: vec![],
            icc: Ref::new(1),
            font: Ref::new(1),
            font_used: false,
            text_fonts: BTreeMap::new(),
        };
        w.page_tree = w.alloc();
        w.icc = w.alloc();
        w.font = w.alloc();
        let profile = miniz_oxide::deflate::compress_to_vec_zlib(&icc::srgb_profile(), 6);
        let icc_ref = w.icc;
        let mut s = w.pdf.icc_profile(icc_ref, &profile);
        s.n(3).filter(Filter::FlateDecode);
        s.alternate().srgb();
        s.finish();
        w
    }

    fn alloc(&mut self) -> Ref {
        let r = Ref::new(self.next);
        self.next += 1;
        r
    }

    /// Reference to an embedded text font (written in `finish`).
    fn text_font(&mut self, index: usize) -> Ref {
        if let Some((r, _)) = self.text_fonts.get(&index) {
            return *r;
        }
        let r = self.alloc();
        self.text_fonts.insert(index, (r, BTreeMap::new()));
        r
    }

    /// Glyph-id string for `s`, recording glyphs for the ToUnicode map.
    fn encode_text(&mut self, index: usize, s: &str) -> Vec<u8> {
        let m = text::metrics(index);
        let used = &mut self.text_fonts.get_mut(&index).expect("font registered").1;
        let mut out = Vec::with_capacity(s.len() * 2);
        for c in s.chars() {
            let g = m.glyph(c);
            used.entry(g).or_insert(c);
            out.extend(g.to_be_bytes());
        }
        out
    }

    fn write_text_fonts(&mut self) {
        let fonts = std::mem::take(&mut self.text_fonts);
        for (index, (type0, used)) in fonts {
            let ff = &text::FONT_FILES[index];
            let m = text::metrics(index);
            let cid = self.alloc();
            let desc = self.alloc();
            let file = self.alloc();
            let cmap = self.alloc();
            let base = Name(ff.ps_name.as_bytes());
            let info = SystemInfo { registry: Str(b"Adobe"), ordering: Str(b"Identity"), supplement: 0 };
            self.pdf
                .type0_font(type0)
                .base_font(base)
                .encoding_predefined(Name(b"Identity-H"))
                .descendant_font(cid)
                .to_unicode(cmap);
            let mut c = self.pdf.cid_font(cid);
            c.subtype(CidFontType::Type2);
            c.base_font(base);
            c.system_info(info);
            c.font_descriptor(desc);
            c.default_width(m.advance_1000(0));
            c.cid_to_gid_map_predefined(Name(b"Identity"));
            c.widths().consecutive(0, (0..m.num_glyphs).map(|g| m.advance_1000(g)));
            c.finish();
            let k = 1000.0 / m.units_per_em;
            let mut flags = FontFlags::SYMBOLIC;
            if ff.italic {
                flags |= FontFlags::ITALIC;
            }
            if ff.family == "libre-baskerville" || ff.family == "playfair-display" {
                flags |= FontFlags::SERIF;
            }
            if ff.family == "courier-prime" {
                flags |= FontFlags::FIXED_PITCH;
            }
            if ff.family == "caveat" {
                flags |= FontFlags::SCRIPT;
            }
            self.pdf
                .font_descriptor(desc)
                .name(base)
                .flags(flags)
                .bbox(PRect::new(
                    (m.bbox[0] * k) as f32,
                    (m.bbox[1] * k) as f32,
                    (m.bbox[2] * k) as f32,
                    (m.bbox[3] * k) as f32,
                ))
                .italic_angle(m.italic_angle as f32)
                .ascent((m.ascender * k) as f32)
                .descent((m.descender * k) as f32)
                .cap_height((m.cap_height * k) as f32)
                .stem_v(if ff.bold { 140.0 } else { 80.0 })
                .font_file2(file);
            let data = miniz_oxide::deflate::compress_to_vec_zlib(ff.data, 6);
            self.pdf
                .stream(file, &data)
                .filter(Filter::FlateDecode)
                .pair(Name(b"Length1"), ff.data.len() as i32);
            let mut uni = UnicodeCmap::new(Name(b"Yearbook-UTF16"), info);
            for (g, ch) in used {
                uni.pair(g, ch);
            }
            let bytes = uni.finish();
            self.pdf.cmap(cmap, &bytes).name(Name(b"Yearbook-UTF16")).system_info(info);
        }
    }

    fn write_image(&mut self, p: &Prepared) -> Ref {
        let r = self.alloc();
        let icc = self.icc;
        let mut img = self.pdf.image_xobject(r, &p.jpeg);
        img.filter(Filter::DctDecode);
        img.width(p.px_w as i32);
        img.height(p.px_h as i32);
        img.color_space().icc_based(icc);
        img.bits_per_component(8);
        img.finish();
        r
    }

    #[allow(clippy::too_many_arguments)]
    fn add_page(
        &mut self,
        w: f64,
        h: f64,
        content: &[u8],
        xobjects: &[(String, Ref)],
        text_fonts: &[(String, Ref)],
        trim: Option<Rect>,
        with_font: bool,
    ) {
        let page_id = self.alloc();
        let content_id = self.alloc();
        let compressed = miniz_oxide::deflate::compress_to_vec_zlib(content, 6);
        self.pdf.stream(content_id, &compressed).filter(Filter::FlateDecode);
        let parent = self.page_tree;
        let icc = self.icc;
        let font = self.font;
        if with_font {
            self.font_used = true;
        }
        let mut page = self.pdf.page(page_id);
        let media = PRect::new(0.0, 0.0, w as f32, h as f32);
        page.media_box(media);
        page.bleed_box(media);
        if let Some(t) = trim {
            page.trim_box(PRect::new(t.x as f32, t.y as f32, t.right() as f32, t.bottom() as f32));
        } else {
            page.trim_box(media);
        }
        page.parent(parent);
        page.contents(content_id);
        let mut res = page.resources();
        let mut cs = res.color_spaces();
        cs.insert(Name(b"CS0")).start::<pdf_writer::writers::ColorSpace>().icc_based(icc);
        cs.finish();
        if !xobjects.is_empty() {
            let mut xo = res.x_objects();
            for (name, r) in xobjects {
                xo.pair(Name(name.as_bytes()), *r);
            }
            xo.finish();
        }
        if with_font || !text_fonts.is_empty() {
            let mut fd = res.fonts();
            if with_font {
                fd.pair(Name(b"F1"), font);
            }
            for (name, r) in text_fonts {
                fd.pair(Name(name.as_bytes()), *r);
            }
            fd.finish();
        }
        res.finish();
        page.finish();
        self.pages.push(page_id);
    }

    fn add_form(&mut self, r: &Rendered) -> Ref {
        let id = self.alloc();
        let compressed = miniz_oxide::deflate::compress_to_vec_zlib(&r.content, 6);
        let icc = self.icc;
        let mut form = self.pdf.form_xobject(id, &compressed);
        form.filter(Filter::FlateDecode);
        form.bbox(PRect::new(0.0, 0.0, r.w as f32, r.h as f32));
        let mut res = form.resources();
        let mut cs = res.color_spaces();
        cs.insert(Name(b"CS0")).start::<pdf_writer::writers::ColorSpace>().icc_based(icc);
        cs.finish();
        if !r.images.is_empty() {
            let mut xo = res.x_objects();
            for (name, rf) in &r.images {
                xo.pair(Name(name.as_bytes()), *rf);
            }
            xo.finish();
        }
        if !r.fonts.is_empty() {
            let mut fd = res.fonts();
            for (name, rf) in &r.fonts {
                fd.pair(Name(name.as_bytes()), *rf);
            }
            fd.finish();
        }
        res.finish();
        form.finish();
        id
    }

    fn finish(mut self, title: &str, pdfx: bool) -> Vec<u8> {
        self.write_text_fonts();
        let catalog_id = self.alloc();
        let info_id = self.alloc();
        let tree = self.page_tree;
        let count = self.pages.len() as i32;
        self.pdf.pages(tree).kids(self.pages.iter().copied()).count(count);
        if self.font_used {
            let f = self.font;
            self.pdf
                .type1_font(f)
                .base_font(Name(b"Helvetica"))
                .encoding_predefined(Name(b"WinAnsiEncoding"));
        }
        let mut cat = self.pdf.catalog(catalog_id);
        cat.pages(tree);
        if pdfx {
            let mut intents = cat.output_intents();
            let mut oi = intents.push();
            oi.subtype(OutputIntentSubtype::PDFX);
            oi.output_condition_identifier(TextStr("sRGB IEC61966-2.1"));
            oi.output_condition(TextStr("sRGB IEC61966-2.1"));
            oi.registry_name(TextStr("http://www.color.org"));
            oi.info(TextStr("sRGB IEC61966-2.1"));
            oi.dest_output_profile(self.icc);
            oi.finish();
            intents.finish();
        }
        cat.finish();
        let date = pdf_date();
        let mut info = self.pdf.document_info(info_id);
        info.title(TextStr(title));
        info.creator(TextStr("Yearbook"));
        info.producer(TextStr(concat!("Yearbook ", env!("CARGO_PKG_VERSION"), " (pdf-writer)")));
        info.creation_date(date);
        info.modified_date(date);
        info.trapped(TrappingStatus::NotTrapped);
        if pdfx {
            info.pair(Name(b"GTS_PDFXVersion"), Str(b"PDF/X-3:2002"));
        }
        info.finish();
        let id = crate::imaging::content_hash(format!("{title}{}", now_ms()).as_bytes()).into_bytes();
        let id16: Vec<u8> = id.iter().copied().cycle().take(16).collect();
        self.pdf.set_file_id((id16.clone(), id16));
        self.pdf.finish()
    }
}

fn pdf_date() -> pdf_writer::Date {
    let secs = now_ms() / 1000;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    // civil-from-days (Howard Hinnant)
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    pdf_writer::Date::new(y as u16)
        .month(m as u8)
        .day(d as u8)
        .hour((rem / 3600) as u8)
        .minute(((rem % 3600) / 60) as u8)
        .second((rem % 60) as u8)
        .utc_offset_hour(0)
        .utc_offset_minute(0)
}

/// Spread coordinates → PDF page coordinates for a region.
fn region_to_pdf(media: &Rect) -> Affine {
    Affine { a: 1.0, b: 0.0, c: 0.0, d: -1.0, e: -media.x, f: media.bottom() }
}

fn hex_to_rgb(c: &str) -> Option<[f32; 3]> {
    if !crate::ops::is_hex_color(c) {
        return None;
    }
    let v = u32::from_str_radix(&c[1..], 16).ok()?;
    Some([((v >> 16) & 255) as f32 / 255.0, ((v >> 8) & 255) as f32 / 255.0, (v & 255) as f32 / 255.0])
}

struct RenderCtx<'a> {
    store: &'a Store,
    lib: &'a Library,
    dpi: u32,
    quality: u8,
}

fn prepare(ctx: &RenderCtx, frame: &Frame, clip: &Rect) -> Result<Option<(Prepared, f64)>> {
    let Some(pid) = &frame.photo_id else { return Ok(None) };
    let photo = ctx.lib.photo(pid).ok_or_else(|| Error::not_found("photo", pid))?;
    let iw = photo.width as f64;
    let ih = photo.height as f64;
    let Some(src) = placement::visible_source_rect(frame, iw, ih, clip) else {
        return Ok(None);
    };
    let path = ctx.store.photo_path(photo);
    let img = imaging::decode_oriented(&path)?;
    // Stored dimensions are authoritative for placement; tolerate files
    // whose decoded size differs slightly (should not happen).
    let (dw, dh) = (img.width() as f64, img.height() as f64);
    let (sx, sy) = (dw / iw, dh / ih);
    let x0 = (src.x * sx).floor().max(0.0) as u32;
    let y0 = (src.y * sy).floor().max(0.0) as u32;
    let x1 = ((src.right() * sx).ceil() as u32).min(img.width());
    let y1 = ((src.bottom() * sy).ceil() as u32).min(img.height());
    if x1 <= x0 || y1 <= y0 {
        return Ok(None);
    }
    let crop = img.crop_imm(x0, y0, x1 - x0, y1 - y0);
    let pt_per_px = placement::image_scale(frame, iw, ih) / sx.max(1e-9);
    let dpi = 72.0 / pt_per_px;
    let want = ctx.dpi as f64;
    let crop = if dpi > want * 1.02 {
        let k = want / dpi;
        let nw = ((crop.width() as f64) * k).round().max(1.0) as u32;
        let nh = ((crop.height() as f64) * k).round().max(1.0) as u32;
        crop.resize_exact(nw, nh, image::imageops::FilterType::Lanczos3)
    } else {
        crop
    };
    let rgb = imaging::to_rgb_on_white(&crop);
    let jpeg = imaging::encode_jpeg(&rgb, ctx.quality)?;
    // Unit square → source pixels (original image coordinates).
    let cx0 = x0 as f64 / sx;
    let cy0 = y0 as f64 / sy;
    let cw = (x1 - x0) as f64 / sx;
    let ch = (y1 - y0) as f64 / sy;
    let unit = Affine { a: cw, b: 0.0, c: 0.0, d: -ch, e: cx0, f: cy0 + ch };
    let unit_to_frame = unit.then(&placement::image_to_frame(frame, iw, ih));
    Ok(Some((Prepared { jpeg, px_w: rgb.width(), px_h: rgb.height(), unit_to_frame }, dpi.min(want))))
}

/// Render regions in batches, writing their images into the PDF.
fn render_regions(
    w: &mut Writer,
    ctx: &RenderCtx,
    regions: &[Region],
    warnings: &mut Vec<String>,
    progress: Progress,
    progress_span: (f64, f64),
) -> Result<Vec<Rendered>> {
    let mut out = Vec::with_capacity(regions.len());
    let batch = 6;
    let total = regions.len().max(1);
    for (bi, chunk) in regions.chunks(batch).enumerate() {
        let done = bi * batch;
        progress(
            progress_span.0 + (progress_span.1 - progress_span.0) * done as f64 / total as f64,
            &format!("Rendering {} of {}", done + 1, regions.len()),
        );
        // (region index in chunk, frame index)
        let jobs: Vec<(usize, usize)> = chunk
            .iter()
            .enumerate()
            .flat_map(|(ri, r)| {
                r.spread
                    .frames
                    .iter()
                    .enumerate()
                    .filter(|(_, f)| f.photo_id.is_some())
                    .map(move |(fi, _)| (ri, fi))
            })
            .collect();
        let prepared: Vec<Result<Option<(Prepared, f64)>>> = jobs
            .par_iter()
            .map(|&(ri, fi)| prepare(ctx, &chunk[ri].spread.frames[fi], &chunk[ri].media))
            .collect();
        let mut per_region: Vec<Vec<(usize, Prepared)>> = (0..chunk.len()).map(|_| vec![]).collect();
        for (&(ri, fi), res) in jobs.iter().zip(prepared) {
            match res {
                Ok(Some((p, dpi))) => {
                    if dpi < 150.0 {
                        let f = &chunk[ri].spread.frames[fi];
                        let name = f
                            .photo_id
                            .as_ref()
                            .and_then(|id| ctx.lib.photo(id))
                            .map(|p| p.filename.clone())
                            .unwrap_or_default();
                        warnings.push(format!(
                            "{}: {} prints at {:.0} dpi (150+ recommended)",
                            chunk[ri].label, name, dpi
                        ));
                    }
                    per_region[ri].push((fi, p));
                }
                Ok(None) => {}
                Err(e) => warnings.push(format!("{}: {}", chunk[ri].label, e.message)),
            }
        }
        for (ri, region) in chunk.iter().enumerate() {
            let mut content = Content::new();
            let to_pdf = region_to_pdf(&region.media);
            if let Some(rgb) = region.background.as_deref().and_then(hex_to_rgb) {
                content.set_fill_color_space(Name(b"CS0"));
                content.set_fill_color(rgb);
                content.rect(0.0, 0.0, region.media.w as f32, region.media.h as f32);
                content.fill_nonzero();
            }
            let mut images = vec![];
            let mut fonts: Vec<(String, Ref)> = vec![];
            let mut prepared: BTreeMap<usize, Prepared> = std::mem::take(&mut per_region[ri]).into_iter().collect();
            // Draw frames in stacking order so text and photos overlap correctly.
            for (fi, frame) in region.spread.frames.iter().enumerate() {
                let frame_to_pdf = placement::frame_to_spread(frame).then(&to_pdf);
                if let Some(t) = &frame.text {
                    draw_text(w, &mut content, &mut fonts, t, frame, &frame_to_pdf);
                    continue;
                }
                let Some(prep) = prepared.remove(&fi) else { continue };
                let img_ref = w.write_image(&prep);
                let name = format!("Im{}", images.len());
                images.push((name.clone(), img_ref));
                content.save_state();
                content.transform(frame_to_pdf.to_array());
                content.rect(0.0, 0.0, frame.w as f32, frame.h as f32);
                content.clip_nonzero();
                content.end_path();
                content.transform(prep.unit_to_frame.to_array());
                content.x_object(Name(name.as_bytes()));
                content.restore_state();
            }
            let empty = region.spread.frames.iter().filter(|f| f.is_empty_slot()).count();
            if empty > 0 {
                let visible = region
                    .spread
                    .frames
                    .iter()
                    .filter(|f| f.is_empty_slot())
                    .any(|f| f.rect().intersect(&region.media).is_some());
                if visible {
                    warnings.push(format!("{}: has empty photo frames (they print blank)", region.label));
                }
            }
            out.push(Rendered {
                content: content.finish().into_vec(),
                images,
                fonts,
                w: region.media.w,
                h: region.media.h,
            });
        }
    }
    Ok(out)
}

/// Draw a text frame. `frame_to_pdf` maps frame-local points (y down) to
/// the PDF page.
fn draw_text(
    w: &mut Writer,
    content: &mut Content,
    fonts: &mut Vec<(String, Ref)>,
    t: &TextContent,
    frame: &Frame,
    frame_to_pdf: &Affine,
) {
    if t.text.trim().is_empty() {
        return;
    }
    let index = text::font_index(&t.font, t.bold, t.italic);
    let font_ref = w.text_font(index);
    let name = format!("T{index}");
    if !fonts.iter().any(|(n, _)| n == &name) {
        fonts.push((name.clone(), font_ref));
    }
    let rgb = hex_to_rgb(&t.color).unwrap_or([0.0, 0.0, 0.0]);
    content.save_state();
    content.transform(frame_to_pdf.to_array());
    content.set_fill_color_space(Name(b"CS0"));
    content.set_fill_color(rgb);
    content.begin_text();
    content.set_font(Name(name.as_bytes()), t.size as f32);
    for line in text::layout(t, frame.w) {
        if line.text.is_empty() {
            continue;
        }
        // The frame space is y-down; flip text back upright.
        content.set_text_matrix([1.0, 0.0, 0.0, -1.0, line.x as f32, line.baseline as f32]);
        let bytes = w.encode_text(index, &line.text);
        content.show(Str(&bytes));
    }
    content.end_text();
    content.restore_state();
}

fn safe_name(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let s = s.trim().to_string();
    if s.is_empty() {
        "book".into()
    } else {
        s
    }
}

/// Name of the folder a book's PDFs go in when all books share one parent
/// folder. Books with the same name get a piece of their id added, so one
/// never replaces another's files.
pub fn book_folder_name(project: &Project, all: &[crate::model::ProjectSummary]) -> String {
    let short = |name: &str| safe_name(name).chars().take(80).collect::<String>().trim_end().to_string();
    let name = short(&project.name);
    let key = name.to_lowercase();
    if all.iter().any(|p| p.id != project.id && short(&p.name).to_lowercase() == key) {
        let id: Vec<char> = project.id.chars().collect();
        let tail: String = id[id.len().saturating_sub(4)..].iter().collect();
        return format!("{name} ({tail})");
    }
    name
}

fn write_file(dir: &Path, name: &str, bytes: &[u8]) -> Result<String> {
    std::fs::create_dir_all(dir).map_err(|e| Error::io(dir, e))?;
    let p: PathBuf = dir.join(name);
    std::fs::write(&p, bytes).map_err(|e| Error::io(&p, e))?;
    Ok(p.display().to_string())
}

fn interior_regions(project: &Project) -> Vec<Region<'_>> {
    layout::pages(project)
        .into_iter()
        .map(|pg| Region {
            spread: &project.spreads[pg.spread_index],
            media: pg.bleed,
            background: project.spreads[pg.spread_index].page_background(pg.side == Side::Left).cloned(),
            label: format!("Page {}", pg.number),
        })
        .collect()
}

/// Validation messages shown before exporting to Blurb.
pub fn blurb_issues(project: &Project) -> Vec<String> {
    let mut v = vec![];
    let Some(b) = &project.format.blurb else {
        v.push("This book is not set up for Blurb".into());
        return v;
    };
    let Some(prod) = crate::blurb::product(&b.product) else {
        v.push(format!("Unknown Blurb product {}", b.product));
        return v;
    };
    let (min, max) = crate::blurb::page_limits(prod, &b.paper, b.cover);
    let n = project.page_count();
    if n < min {
        v.push(format!("Blurb needs at least {min} pages for this book; it has {n}"));
    }
    if n > max {
        v.push(format!("Blurb allows at most {max} pages with this paper; the book has {n}"));
    }
    v
}

pub fn export_blurb(
    store: &Store,
    lib: &Library,
    project: &Project,
    out_dir: &Path,
    progress: Progress,
) -> Result<ExportReport> {
    let b = project.format.blurb.as_ref().ok_or_else(|| Error::invalid("not a Blurb project"))?;
    let mut report = ExportReport { pages: project.page_count(), ..Default::default() };
    report.warnings.extend(blurb_issues(project));
    let ctx = RenderCtx {
        store,
        lib,
        dpi: project.export.blurb.dpi,
        quality: project.export.blurb.jpeg_quality,
    };
    let base = safe_name(&project.name);

    // Interior
    let mut w = Writer::new(true);
    let regions = interior_regions(project);
    let rendered = render_regions(&mut w, &ctx, &regions, &mut report.warnings, progress, (0.0, 0.85))?;
    let bleed = project.format.bleed;
    for (pg, r) in layout::pages(project).iter().zip(rendered.iter()) {
        let trim_x = if pg.side == Side::Left { bleed } else { 0.0 };
        let trim = Rect::new(trim_x, bleed, project.format.width, project.format.height);
        w.add_page(r.w, r.h, &r.content, &r.images, &r.fonts, Some(trim), false);
    }
    let bytes = w.finish(&format!("{} - interior", project.name), true);
    report.files.push(write_file(out_dir, &format!("{base} - interior.pdf"), &bytes)?);
    drop(bytes);

    // Cover
    progress(0.88, "Rendering cover");
    let geom = crate::blurb::cover_geometry(&b.product, b.cover, &b.paper, project.page_count())
        .ok_or_else(|| Error::invalid("this product has no such cover"))?;
    let empty = Spread::new("cover".into());
    let cover = project.cover.as_ref().unwrap_or(&empty);
    let mut w = Writer::new(true);
    let region = Region { spread: cover, media: geom.bleed_rect(), background: cover.background.clone(), label: "Cover".into() };
    let rendered = render_regions(&mut w, &ctx, &[region], &mut report.warnings, progress, (0.88, 0.98))?;
    let r = &rendered[0];
    let trim = Rect::new(geom.bleed, geom.bleed, geom.width, geom.height);
    w.add_page(r.w, r.h, &r.content, &r.images, &r.fonts, Some(trim), false);
    let bytes = w.finish(&format!("{} - cover", project.name), true);
    report.files.push(write_file(out_dir, &format!("{base} - cover.pdf"), &bytes)?);
    progress(1.0, "Done");
    Ok(report)
}

/// Paper size in points (portrait) for a named sheet.
pub fn paper_size(name: &str, custom: (f64, f64)) -> Option<(f64, f64)> {
    Some(match name {
        "letter" => (612.0, 792.0),
        "legal" => (612.0, 1008.0),
        "tabloid" => (792.0, 1224.0),
        "a5" => (419.53, 595.28),
        "a4" => (595.28, 841.89),
        "a3" => (841.89, 1190.55),
        "custom" if custom.0 > 0.0 && custom.1 > 0.0 => custom,
        _ => return None,
    })
}

/// One side of one sheet in a signature.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetSide {
    pub signature: usize,
    pub sheet: usize,
    pub front: bool,
    /// 1-based page numbers; `None` = blank padding.
    pub left: Option<usize>,
    pub right: Option<usize>,
}

/// Saddle-stitch imposition per signature. Pages are padded to a multiple
/// of 4; the last signature uses only as many sheets as it needs.
pub fn impose(page_count: usize, sheets_per_signature: usize) -> (Vec<SheetSide>, usize) {
    let padded = page_count.div_ceil(4) * 4;
    let per_sig = sheets_per_signature.max(1) * 4;
    let mut out = vec![];
    let mut base = 0;
    let mut sig = 0;
    while base < padded {
        let pages_here = per_sig.min(padded - base);
        let sheets = pages_here / 4;
        let real = |n: usize| if n <= page_count { Some(n) } else { None };
        for i in 0..sheets {
            out.push(SheetSide {
                signature: sig,
                sheet: i,
                front: true,
                left: real(base + pages_here - 2 * i),
                right: real(base + 2 * i + 1),
            });
            out.push(SheetSide {
                signature: sig,
                sheet: i,
                front: false,
                left: real(base + 2 * i + 2),
                right: real(base + pages_here - 2 * i - 1),
            });
        }
        base += pages_here;
        sig += 1;
    }
    (out, padded - page_count)
}

/// Summary of a DIY export for the UI, without rendering anything.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiyPlan {
    pub pages: usize,
    pub padded_pages: usize,
    pub signatures: usize,
    pub sheets: usize,
    pub sheet_width: f64,
    pub sheet_height: f64,
    pub fits: bool,
    pub pages_per_signature: usize,
}

const SLUG: f64 = 36.0;

fn sheet_for(block_w: f64, block_h: f64, s: &DiySettings, need_slug: bool) -> (f64, f64, bool) {
    let margin = if need_slug { SLUG } else { 9.0 };
    match paper_size(&s.paper, (s.paper_width, s.paper_height)) {
        None => (block_w + 2.0 * margin, block_h + 2.0 * margin, true),
        Some((pw, ph)) => {
            let (a, b) = (pw.min(ph), pw.max(ph));
            let landscape = (b, a);
            let portrait = (a, b);
            let fits = |(w, h): (f64, f64)| block_w <= w + 0.01 && block_h <= h + 0.01;
            if block_w >= block_h {
                if fits(landscape) {
                    (landscape.0, landscape.1, true)
                } else if fits(portrait) {
                    (portrait.0, portrait.1, true)
                } else {
                    (landscape.0, landscape.1, false)
                }
            } else if fits(portrait) {
                (portrait.0, portrait.1, true)
            } else if fits(landscape) {
                (landscape.0, landscape.1, true)
            } else {
                (portrait.0, portrait.1, false)
            }
        }
    }
}

pub fn diy_plan(project: &Project) -> DiyPlan {
    let s = &project.export.diy;
    let f = &project.format;
    let pages = project.page_count();
    let marks = s.crop_marks || s.bleed_marks || s.fold_marks || s.labels;
    match s.imposition {
        Imposition::Signatures => {
            let (sides, blanks) = impose(pages, s.sheets_per_signature as usize);
            let (sw, sh, fits) = sheet_for(2.0 * f.width + 2.0 * f.bleed, f.height + 2.0 * f.bleed, s, marks);
            DiyPlan {
                pages,
                padded_pages: pages + blanks,
                signatures: sides.iter().map(|x| x.signature).max().map(|m| m + 1).unwrap_or(0),
                sheets: sides.len() / 2,
                sheet_width: sw,
                sheet_height: sh,
                fits,
                pages_per_signature: s.sheets_per_signature as usize * 4,
            }
        }
        Imposition::Single => {
            let (sw, sh, fits) = sheet_for(f.width + 2.0 * f.bleed, f.height + 2.0 * f.bleed, s, marks);
            DiyPlan {
                pages,
                padded_pages: pages,
                signatures: 0,
                sheets: pages,
                sheet_width: sw,
                sheet_height: sh,
                fits,
                pages_per_signature: 0,
            }
        }
    }
}

pub fn export_diy(
    store: &Store,
    lib: &Library,
    project: &Project,
    out_dir: &Path,
    progress: Progress,
) -> Result<ExportReport> {
    let s = project.export.diy.clone();
    let f = project.format.clone();
    let b = f.bleed;
    let ctx = RenderCtx { store, lib, dpi: s.dpi, quality: s.jpeg_quality };
    let mut report = ExportReport { pages: project.page_count(), ..Default::default() };
    let base = safe_name(&project.name);
    let marks_on = s.crop_marks || s.bleed_marks || s.fold_marks || s.labels;
    let plan = diy_plan(project);
    if !plan.fits {
        report.warnings.push(format!(
            "The imposed pages ({:.2} × {:.2} in with bleed) do not fit on the selected paper; choose a larger sheet or 'Fit to content'",
            match s.imposition {
                Imposition::Signatures => (2.0 * f.width + 2.0 * b) / 72.0,
                Imposition::Single => (f.width + 2.0 * b) / 72.0,
            },
            (f.height + 2.0 * b) / 72.0
        ));
    }
    let span_end = if project.cover.is_some() { 0.85 } else { 0.97 };

    let mut w = Writer::new(false);
    let regions = interior_regions(project);
    let pages_meta = layout::pages(project);
    let rendered = render_regions(&mut w, &ctx, &regions, &mut report.warnings, progress, (0.0, span_end))?;
    let forms: Vec<Ref> = rendered.iter().map(|r| w.add_form(r)).collect();
    let (sw, sh) = (plan.sheet_width, plan.sheet_height);
    let title = ascii(&project.name);

    match s.imposition {
        Imposition::Signatures => {
            let (sides, blanks) = impose(pages_meta.len(), s.sheets_per_signature as usize);
            report.blank_pages_added = blanks;
            report.sheets = sides.len() / 2;
            report.signatures = plan.signatures;
            let block_w = 2.0 * f.width + 2.0 * b;
            let block_h = f.height + 2.0 * b;
            let bx = (sw - block_w) / 2.0;
            let by = (sh - block_h) / 2.0;
            let fold_x = bx + b + f.width;
            let sig_count = plan.signatures;
            for side in &sides {
                let mut c = Content::new();
                let rotate = !side.front && s.duplex == Duplex::LongEdge;
                if rotate {
                    c.save_state();
                    c.transform([-1.0, 0.0, 0.0, -1.0, sw as f32, sh as f32]);
                }
                let mut xobjects = vec![];
                // Left page: its bleed box starts at the block's left edge.
                // Right page: its trim starts at the fold.
                for (slot, page) in [(Side::Left, side.left), (Side::Right, side.right)] {
                    let Some(n) = page else { continue };
                    let form = forms[n - 1];
                    let name = format!("P{}", xobjects.len());
                    xobjects.push((name.clone(), form));
                    let x = match slot {
                        Side::Left => bx,
                        Side::Right => fold_x,
                    };
                    c.save_state();
                    c.transform([1.0, 0.0, 0.0, 1.0, x as f32, by as f32]);
                    c.x_object(Name(name.as_bytes()));
                    c.restore_state();
                }
                let trim = Rect::new(bx + b, by + b, 2.0 * f.width, f.height);
                marks::draw(
                    &mut c,
                    &trim,
                    b,
                    &marks::MarkOpts {
                        crop: s.crop_marks,
                        bleed: s.bleed_marks,
                        folds: if s.fold_marks { vec![fold_x] } else { vec![] },
                    },
                );
                let with_font = s.labels;
                if with_font {
                    let label = format!(
                        "{title}  -  signature {}/{}  -  sheet {}/{}  -  {}  -  pages {} | {}",
                        side.signature + 1,
                        sig_count,
                        side.sheet + 1,
                        sides.iter().filter(|x| x.signature == side.signature).count() / 2,
                        if side.front { "front" } else { "back" },
                        side.left.map(|n| n.to_string()).unwrap_or_else(|| "blank".into()),
                        side.right.map(|n| n.to_string()).unwrap_or_else(|| "blank".into()),
                    );
                    marks::label(&mut c, bx + b, (by - 22.0).max(4.0), &label);
                }
                if rotate {
                    c.restore_state();
                }
                w.add_page(sw, sh, &c.finish().into_vec(), &xobjects, &[], None, with_font);
            }
        }
        Imposition::Single => {
            report.sheets = pages_meta.len();
            for (pg, form) in pages_meta.iter().zip(forms.iter()) {
                let mut c = Content::new();
                // Centre the trim box on the sheet.
                let media = pg.bleed;
                let trim_off_x = pg.trim.x - media.x;
                let tx = (sw - f.width) / 2.0 - trim_off_x;
                let ty = (sh - f.height) / 2.0 - b;
                c.save_state();
                c.transform([1.0, 0.0, 0.0, 1.0, tx as f32, ty as f32]);
                c.x_object(Name(b"P0"));
                c.restore_state();
                let trim = Rect::new((sw - f.width) / 2.0, (sh - f.height) / 2.0, f.width, f.height);
                marks::draw(
                    &mut c,
                    &trim,
                    b,
                    &marks::MarkOpts { crop: s.crop_marks, bleed: s.bleed_marks, folds: vec![] },
                );
                if s.labels {
                    marks::label(&mut c, trim.x, (trim.y - b - 22.0).max(4.0), &format!("{title}  -  page {}", pg.number));
                }
                w.add_page(sw, sh, &c.finish().into_vec(), &[("P0".into(), *form)], &[], None, s.labels);
            }
        }
    }
    let suffix = match s.imposition {
        Imposition::Signatures => "signatures",
        Imposition::Single => "pages",
    };
    let bytes = w.finish(&format!("{} - {suffix}", project.name), false);
    report.files.push(write_file(out_dir, &format!("{base} - {suffix}.pdf"), &bytes)?);
    drop(bytes);

    if let (Some(cover), Some(geom)) = (project.cover.as_ref(), layout::cover_geometry(project)) {
        progress(0.9, "Rendering cover");
        let mut w = Writer::new(false);
        let region = Region { spread: cover, media: geom.bleed_rect(), background: cover.background.clone(), label: "Cover".into() };
        let r = render_regions(&mut w, &ctx, &[region], &mut report.warnings, progress, (0.9, 0.98))?
            .pop()
            .unwrap();
        let form = w.add_form(&r);
        let margin = if marks_on { SLUG } else { 9.0 };
        let (cw, ch) = (r.w + 2.0 * margin, r.h + 2.0 * margin);
        let mut c = Content::new();
        c.save_state();
        c.transform([1.0, 0.0, 0.0, 1.0, margin as f32, margin as f32]);
        c.x_object(Name(b"C0"));
        c.restore_state();
        let trim = Rect::new(margin + geom.bleed, margin + geom.bleed, geom.width, geom.height);
        let folds = if s.fold_marks {
            vec![trim.x + geom.spine.x, trim.x + geom.spine.right()]
        } else {
            vec![]
        };
        marks::draw(&mut c, &trim, geom.bleed, &marks::MarkOpts { crop: s.crop_marks, bleed: s.bleed_marks, folds });
        if s.labels {
            marks::label(&mut c, trim.x, 6.0, &format!("{title}  -  cover  -  spine {:.3} in", geom.spine.w / 72.0));
        }
        w.add_page(cw, ch, &c.finish().into_vec(), &[("C0".into(), form)], &[], None, s.labels);
        let bytes = w.finish(&format!("{} - cover", project.name), false);
        report.files.push(write_file(out_dir, &format!("{base} - cover.pdf"), &bytes)?);
    }
    progress(1.0, "Done");
    Ok(report)
}

fn ascii(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii() && !c.is_control() { c } else { '?' }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_signature_of_two_sheets() {
        let (sides, blanks) = impose(8, 4);
        assert_eq!(blanks, 0);
        assert_eq!(sides.len(), 4);
        assert_eq!((sides[0].left, sides[0].right), (Some(8), Some(1)));
        assert_eq!((sides[1].left, sides[1].right), (Some(2), Some(7)));
        assert_eq!((sides[2].left, sides[2].right), (Some(6), Some(3)));
        assert_eq!((sides[3].left, sides[3].right), (Some(4), Some(5)));
    }

    #[test]
    fn multiple_signatures_and_padding() {
        // 22 pages, 2 sheets (8 pages) per signature -> 8 + 8 + 8 (padded to 24).
        let (sides, blanks) = impose(22, 2);
        assert_eq!(blanks, 2);
        assert_eq!(sides.iter().filter(|s| s.signature == 2).count(), 4);
        let s2 = &sides[8];
        assert_eq!((s2.left, s2.right), (None, Some(17))); // page 24 blank
        let s3 = &sides[9];
        assert_eq!((s3.left, s3.right), (Some(18), None)); // page 23 blank
        // every page appears exactly once
        let mut all: Vec<usize> = sides.iter().flat_map(|s| [s.left, s.right]).flatten().collect();
        all.sort();
        assert_eq!(all, (1..=22).collect::<Vec<_>>());
    }
}

//! Bundled fonts and text layout.
//!
//! The same greedy line-breaking algorithm is implemented in
//! `src/lib/text.ts` for the editor; both use the fonts' own advance widths
//! (no kerning, no ligatures) and the `hhea` ascender/descender, so line
//! breaks and baselines match between the screen and the PDF. Change both
//! files together.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::Serialize;

use crate::model::{TextAlign, TextContent};

pub struct FontFile {
    pub family: &'static str,
    pub bold: bool,
    pub italic: bool,
    /// PostScript-style name used in PDFs.
    pub ps_name: &'static str,
    pub data: &'static [u8],
}

macro_rules! font {
    ($family:expr, $bold:expr, $italic:expr, $ps:expr, $file:expr) => {
        FontFile {
            family: $family,
            bold: $bold,
            italic: $italic,
            ps_name: $ps,
            data: include_bytes!(concat!("../../../assets/fonts/", $file)),
        }
    };
}

pub static FONT_FILES: &[FontFile] = &[
    font!("lato", false, false, "Lato-Regular", "Lato-Regular.ttf"),
    font!("lato", true, false, "Lato-Bold", "Lato-Bold.ttf"),
    font!("lato", false, true, "Lato-Italic", "Lato-Italic.ttf"),
    font!("lato", true, true, "Lato-BoldItalic", "Lato-BoldItalic.ttf"),
    font!("libre-baskerville", false, false, "LibreBaskerville-Regular", "LibreBaskerville-Regular.ttf"),
    font!("libre-baskerville", true, false, "LibreBaskerville-Bold", "LibreBaskerville-Bold.ttf"),
    font!("libre-baskerville", false, true, "LibreBaskerville-Italic", "LibreBaskerville-Italic.ttf"),
    font!("playfair-display", false, false, "PlayfairDisplay-Regular", "PlayfairDisplay-Regular.ttf"),
    font!("playfair-display", true, false, "PlayfairDisplay-Bold", "PlayfairDisplay-Bold.ttf"),
    font!("playfair-display", false, true, "PlayfairDisplay-Italic", "PlayfairDisplay-Italic.ttf"),
    font!("playfair-display", true, true, "PlayfairDisplay-BoldItalic", "PlayfairDisplay-BoldItalic.ttf"),
    font!("caveat", false, false, "Caveat-Regular", "Caveat-Regular.ttf"),
    font!("caveat", true, false, "Caveat-Bold", "Caveat-Bold.ttf"),
    font!("courier-prime", false, false, "CourierPrime-Regular", "CourierPrime-Regular.ttf"),
    font!("courier-prime", true, false, "CourierPrime-Bold", "CourierPrime-Bold.ttf"),
    font!("courier-prime", false, true, "CourierPrime-Italic", "CourierPrime-Italic.ttf"),
    font!("courier-prime", true, true, "CourierPrime-BoldItalic", "CourierPrime-BoldItalic.ttf"),
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Family {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str,
}

pub static FAMILIES: &[Family] = &[
    Family { id: "lato", name: "Lato", category: "Sans serif" },
    Family { id: "libre-baskerville", name: "Libre Baskerville", category: "Serif" },
    Family { id: "playfair-display", name: "Playfair Display", category: "Display" },
    Family { id: "caveat", name: "Caveat", category: "Handwriting" },
    Family { id: "courier-prime", name: "Courier Prime", category: "Typewriter" },
];

pub fn family_exists(id: &str) -> bool {
    FAMILIES.iter().any(|f| f.id == id)
}

/// Index into `FONT_FILES` for a family/style, falling back to the closest
/// available style (e.g. Caveat has no italic).
pub fn font_index(family: &str, bold: bool, italic: bool) -> usize {
    let fam = if family_exists(family) { family } else { "lato" };
    let score = |f: &FontFile| (f.bold == bold) as u8 * 2 + (f.italic == italic) as u8;
    FONT_FILES
        .iter()
        .enumerate()
        .filter(|(_, f)| f.family == fam)
        .max_by_key(|(_, f)| score(f))
        .map(|(i, _)| i)
        .unwrap_or(0)
}

/// Parsed metrics for one font file.
pub struct Metrics {
    pub units_per_em: f64,
    pub ascender: f64,
    pub descender: f64,
    pub cap_height: f64,
    pub italic_angle: f64,
    pub bbox: [f64; 4],
    pub num_glyphs: u16,
    cmap: HashMap<u32, u16>,
    advances: Vec<u16>,
}

impl Metrics {
    pub fn glyph(&self, c: char) -> u16 {
        self.cmap.get(&(c as u32)).copied().unwrap_or(0)
    }

    pub fn advance(&self, gid: u16) -> f64 {
        self.advances.get(gid as usize).copied().unwrap_or(0) as f64
    }

    /// Advance width of a glyph in PDF glyph space (1/1000 em).
    pub fn advance_1000(&self, gid: u16) -> f32 {
        (self.advance(gid) * 1000.0 / self.units_per_em) as f32
    }
}

pub fn metrics(index: usize) -> &'static Metrics {
    static CACHE: OnceLock<Vec<Metrics>> = OnceLock::new();
    &CACHE.get_or_init(|| FONT_FILES.iter().map(|f| parse(f.data)).collect())[index]
}

fn parse(data: &[u8]) -> Metrics {
    let face = ttf_parser::Face::parse(data, 0).expect("bundled font must parse");
    let hhea_asc = face.tables().hhea.ascender as f64;
    let hhea_desc = face.tables().hhea.descender as f64;
    let mut cmap = HashMap::new();
    if let Some(table) = face.tables().cmap {
        for sub in table.subtables {
            if !sub.is_unicode() {
                continue;
            }
            sub.codepoints(|cp| {
                if let Some(g) = sub.glyph_index(cp) {
                    cmap.entry(cp).or_insert(g.0);
                }
            });
        }
    }
    let n = face.number_of_glyphs();
    let advances = (0..n).map(|g| face.glyph_hor_advance(ttf_parser::GlyphId(g)).unwrap_or(0)).collect();
    let bb = face.global_bounding_box();
    Metrics {
        units_per_em: face.units_per_em() as f64,
        ascender: hhea_asc,
        descender: hhea_desc,
        cap_height: face.capital_height().map(|v| v as f64).unwrap_or(hhea_asc * 0.7),
        italic_angle: face.italic_angle() as f64,
        bbox: [bb.x_min as f64, bb.y_min as f64, bb.x_max as f64, bb.y_max as f64],
        num_glyphs: n,
        cmap,
        advances,
    }
}

pub fn face(index: usize) -> ttf_parser::Face<'static> {
    ttf_parser::Face::parse(FONT_FILES[index].data, 0).expect("bundled font must parse")
}

/// One laid-out line, in frame-local points (y down).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub text: String,
    pub x: f64,
    pub baseline: f64,
    pub width: f64,
}

fn text_width(m: &Metrics, s: &str, size: f64) -> f64 {
    let k = size / m.units_per_em;
    let mut w = 0.0;
    for c in s.chars() {
        w += m.advance(m.glyph(c)) * k;
    }
    w
}

/// Break `t` into lines that fit `box_w` and position them.
pub fn layout(t: &TextContent, box_w: f64) -> Vec<Line> {
    let m = metrics(font_index(&t.font, t.bold, t.italic));
    let size = t.size.max(0.1);
    let max_w = box_w.max(1.0) + 1e-6;
    let mut raw: Vec<String> = vec![];
    for para in t.text.split('\n') {
        let mut line = String::new();
        for word in para.split(' ') {
            let cand = if line.is_empty() { word.to_string() } else { format!("{line} {word}") };
            if text_width(m, &cand, size) <= max_w {
                line = cand;
                continue;
            }
            if !line.is_empty() {
                raw.push(std::mem::take(&mut line));
            }
            // The word alone may still be too wide: break it by characters.
            let mut chunk = String::new();
            for c in word.chars() {
                let mut next = chunk.clone();
                next.push(c);
                if !chunk.is_empty() && text_width(m, &next, size) > max_w {
                    raw.push(std::mem::take(&mut chunk));
                    chunk.push(c);
                } else {
                    chunk = next;
                }
            }
            line = chunk;
        }
        raw.push(line);
    }
    let k = size / m.units_per_em;
    let asc = m.ascender * k;
    let desc = m.descender * k;
    let lh = size * t.line_height;
    let half = (lh - (asc - desc)) / 2.0;
    raw.into_iter()
        .enumerate()
        .map(|(i, text)| {
            let width = text_width(m, text.trim_end_matches(' '), size);
            let x = match t.align {
                TextAlign::Left => 0.0,
                TextAlign::Center => (box_w - width) / 2.0,
                TextAlign::Right => box_w - width,
            };
            Line { text, x, baseline: half + asc + i as f64 * lh, width }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_bundled_fonts_parse_and_cover_latin() {
        for (i, f) in FONT_FILES.iter().enumerate() {
            let m = metrics(i);
            assert!(m.units_per_em > 0.0, "{}", f.ps_name);
            for c in "AZaz09 éüñçøß“”’—".chars() {
                assert_ne!(m.glyph(c), 0, "{} lacks {c:?}", f.ps_name);
            }
        }
    }

    #[test]
    fn style_fallback() {
        let i = font_index("caveat", false, true);
        assert_eq!(FONT_FILES[i].ps_name, "Caveat-Regular");
        let j = font_index("nope", true, false);
        assert_eq!(FONT_FILES[j].ps_name, "Lato-Bold");
    }

    #[test]
    fn wraps_words_and_respects_newlines() {
        let t = TextContent { text: "Summer by the sea\nSecond".into(), size: 20.0, ..Default::default() };
        let narrow = layout(&t, 90.0);
        assert!(narrow.len() >= 3, "{narrow:?}");
        assert_eq!(narrow.last().unwrap().text, "Second");
        for l in &narrow {
            assert!(l.width <= 90.0 + 1e-6 || !l.text.contains(' '));
        }
        let wide = layout(&t, 1000.0);
        assert_eq!(wide.len(), 2);
        assert!((wide[1].baseline - wide[0].baseline - 25.0).abs() < 1e-9);
        // centred
        assert!((wide[0].x - (1000.0 - wide[0].width) / 2.0).abs() < 1e-9);
    }

    #[test]
    fn long_words_break_by_character() {
        let t = TextContent { text: "Supercalifragilistic".into(), size: 30.0, ..Default::default() };
        let lines = layout(&t, 60.0);
        assert!(lines.len() > 2);
        assert_eq!(lines.iter().map(|l| l.text.as_str()).collect::<String>(), "Supercalifragilistic");
    }
}

//! Persistent document model. Everything here is serialized as JSON
//! (camelCase) to the app's data directory and is the shared contract
//! between the Rust core, the UI and AI agents.

use serde::{Deserialize, Serialize};

use crate::geom::Rect;

pub const LIBRARY_VERSION: u32 = 1;
pub const PROJECT_VERSION: u32 = 1;

/// Milliseconds since the Unix epoch.
pub type Timestamp = i64;

pub fn now_ms() -> Timestamp {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub photos: Vec<Photo>,
    #[serde(default)]
    pub albums: Vec<Album>,
}

impl Library {
    pub fn photo(&self, id: &str) -> Option<&Photo> {
        self.photos.iter().find(|p| p.id == id)
    }

    pub fn album(&self, id: &str) -> Option<&Album> {
        self.albums.iter().find(|a| a.id == id)
    }

    pub fn album_mut(&mut self, id: &str) -> Option<&mut Album> {
        self.albums.iter_mut().find(|a| a.id == id)
    }
}

/// A photo copied into app storage. `width`/`height` are the pixel
/// dimensions after applying the EXIF orientation.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Photo {
    pub id: String,
    /// Original file name, e.g. `IMG_0042.JPG`.
    pub filename: String,
    /// Extension of the stored original in `photos/` (lowercase, no dot).
    pub ext: String,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub bytes: u64,
    /// Content hash used to avoid importing the same file twice.
    #[serde(default)]
    pub hash: String,
    #[serde(default)]
    pub file_created: Option<Timestamp>,
    #[serde(default)]
    pub file_modified: Option<Timestamp>,
    /// EXIF DateTimeOriginal, interpreted as UTC.
    #[serde(default)]
    pub taken_at: Option<Timestamp>,
    pub imported_at: Timestamp,
    #[serde(default)]
    pub source_path: Option<String>,
}

impl Photo {
    pub fn aspect(&self) -> f64 {
        if self.height == 0 {
            1.0
        } else {
            self.width as f64 / self.height as f64
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Album {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub photo_ids: Vec<String>,
    pub created_at: Timestamp,
}

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Target {
    /// Upload-ready PDFs for blurb.com (PDF to Book).
    Blurb,
    /// Print-it-yourself: imposed signatures for home/hand binding.
    Diy,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoverKind {
    Softcover,
    /// Linen hardcover with printed dust jacket.
    DustJacket,
    /// Hardcover with the printed image wrapped around the boards.
    ImageWrap,
    /// DIY: a separate printed wrap-around cover (back, spine, front).
    Wrap,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlurbOptions {
    /// Blurb product id (see `blurb::PRODUCTS`), e.g. `standard_landscape`.
    pub product: String,
    pub cover: CoverKind,
    /// Blurb paper id, e.g. `standard`, `premium-matte`.
    pub paper: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Format {
    pub target: Target,
    /// Trim width of a single page in points.
    pub width: f64,
    /// Trim height of a single page in points.
    pub height: f64,
    /// Bleed in points, applied to the top, bottom and outside edge of each
    /// page (never the gutter).
    pub bleed: f64,
    #[serde(default)]
    pub blurb: Option<BlurbOptions>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutPrefs {
    /// Default page margin used by templates, in points.
    pub margin: f64,
    /// Default spacing between template slots, in points.
    pub gap: f64,
}

/// App-wide preferences stored in `settings.json`.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// Default edge margin and gap between photos for templates; new
    /// projects start with these.
    #[serde(default)]
    pub layout: LayoutPrefs,
}

impl Default for LayoutPrefs {
    fn default() -> Self {
        Self { margin: 36.0, gap: 9.0 }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Crop {
    /// Multiplier on the "cover" scale (1.0 = smallest size that fills the
    /// frame at the current rotation).
    #[serde(default = "one")]
    pub zoom: f64,
    /// Horizontal offset of the image centre from the frame centre, as a
    /// fraction of the frame width (frame-local axes).
    #[serde(default)]
    pub x: f64,
    /// Vertical offset as a fraction of the frame height.
    #[serde(default)]
    pub y: f64,
    /// Image rotation inside the frame, degrees clockwise.
    #[serde(default)]
    pub rotation: f64,
}

fn one() -> f64 {
    1.0
}

impl Crop {
    pub fn reset() -> Self {
        Crop { zoom: 1.0, x: 0.0, y: 0.0, rotation: 0.0 }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextAlign {
    Left,
    #[default]
    Center,
    Right,
}

/// Text content of a text frame. Lines wrap at the frame width (see
/// `text::layout`); text is not clipped to the frame height.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextContent {
    pub text: String,
    /// Font family id (see `text::FAMILIES`), e.g. `lato`.
    #[serde(default = "default_font")]
    pub font: String,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    /// Font size in points.
    #[serde(default = "default_text_size")]
    pub size: f64,
    #[serde(default = "default_text_color")]
    pub color: String,
    #[serde(default)]
    pub align: TextAlign,
    /// Line spacing as a multiple of the font size.
    #[serde(default = "default_line_height")]
    pub line_height: f64,
}

fn default_font() -> String {
    "lato".into()
}
fn default_text_size() -> f64 {
    24.0
}
fn default_text_color() -> String {
    "#222222".into()
}
fn default_line_height() -> f64 {
    1.25
}

impl Default for TextContent {
    fn default() -> Self {
        TextContent {
            text: String::new(),
            font: default_font(),
            bold: false,
            italic: false,
            size: default_text_size(),
            color: default_text_color(),
            align: TextAlign::Center,
            line_height: default_line_height(),
        }
    }
}

/// A photo slot ("template space") or, when `text` is set, a text box.
/// Geometry is in spread coordinates: the origin is the top-left trim corner
/// of the left page (or of the cover).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Frame rotation about its centre, degrees clockwise.
    #[serde(default)]
    pub rotation: f64,
    #[serde(default)]
    pub photo_id: Option<String>,
    #[serde(default = "Crop::reset")]
    pub crop: Crop,
    /// Present for text frames (which never hold a photo).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<TextContent>,
}

impl Frame {
    pub fn is_text(&self) -> bool {
        self.text.is_some()
    }

    /// An empty photo slot (not a text box).
    pub fn is_empty_slot(&self) -> bool {
        self.photo_id.is_none() && self.text.is_none()
    }

    pub fn rect(&self) -> Rect {
        Rect::new(self.x, self.y, self.w, self.h)
    }

    pub fn set_rect(&mut self, r: Rect) {
        self.x = r.x;
        self.y = r.y;
        self.w = r.w.max(1.0);
        self.h = r.h.max(1.0);
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Spread {
    pub id: String,
    #[serde(default)]
    pub frames: Vec<Frame>,
    /// Background colour as `#rrggbb`. `None` means white.
    #[serde(default)]
    pub background: Option<String>,
    /// Per-page overrides of `background` (interior spreads only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background_left: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background_right: Option<String>,
}

impl Spread {
    pub fn new(id: String) -> Spread {
        Spread { id, frames: vec![], background: None, background_left: None, background_right: None }
    }

    /// Background of one page of the spread (`left == true` for the left page).
    pub fn page_background(&self, left: bool) -> Option<&String> {
        let o = if left { &self.background_left } else { &self.background_right };
        o.as_ref().or(self.background.as_ref())
    }
}

/// Cover geometry the cover frames were last laid out against. Used to
/// keep frames on the front panel when the spine width changes.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverBasis {
    pub width: f64,
    pub height: f64,
    pub flap: f64,
    pub spine_x: f64,
    pub spine_w: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Imposition {
    /// Folded, nested sheets (saddle-stitch per signature).
    Signatures,
    /// One book page per PDF page.
    Single,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Duplex {
    /// Printer flips along the short edge (the usual setting for landscape
    /// booklet sheets).
    ShortEdge,
    /// Printer flips along the long edge; back sides are rotated 180°.
    LongEdge,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiySettings {
    pub imposition: Imposition,
    /// Sheets of paper folded together into one signature (booklet).
    /// Each sheet carries 4 pages.
    pub sheets_per_signature: u32,
    /// `auto`, `letter`, `legal`, `tabloid`, `a4`, `a3`, `a5` or `custom`.
    pub paper: String,
    /// Custom sheet size in points (used when `paper == "custom"`).
    #[serde(default)]
    pub paper_width: f64,
    #[serde(default)]
    pub paper_height: f64,
    pub crop_marks: bool,
    pub bleed_marks: bool,
    #[serde(default = "yes")]
    pub fold_marks: bool,
    /// Print signature/sheet labels in the margin.
    #[serde(default = "yes")]
    pub labels: bool,
    pub dpi: u32,
    pub duplex: Duplex,
    #[serde(default = "default_quality")]
    pub jpeg_quality: u8,
    /// Spine width for a DIY wrap cover, in points.
    #[serde(default)]
    pub spine_width: f64,
}

fn yes() -> bool {
    true
}

fn default_quality() -> u8 {
    90
}

impl Default for DiySettings {
    fn default() -> Self {
        Self {
            imposition: Imposition::Signatures,
            sheets_per_signature: 4,
            paper: "auto".into(),
            paper_width: 0.0,
            paper_height: 0.0,
            crop_marks: true,
            bleed_marks: false,
            fold_marks: true,
            labels: true,
            dpi: 300,
            duplex: Duplex::ShortEdge,
            jpeg_quality: 90,
            spine_width: 0.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlurbSettings {
    pub dpi: u32,
    pub jpeg_quality: u8,
}

impl Default for BlurbSettings {
    fn default() -> Self {
        Self { dpi: 300, jpeg_quality: 92 }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSettings {
    #[serde(default)]
    pub diy: DiySettings,
    #[serde(default)]
    pub blurb: BlurbSettings,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub version: u32,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
    /// Incremented on every save; used to detect edits made by other
    /// processes (e.g. an AI agent working through the MCP server).
    #[serde(default)]
    pub revision: u64,
    pub format: Format,
    /// Photos available in this project's photo tray, in tray order.
    #[serde(default)]
    pub photo_ids: Vec<String>,
    /// Interior spreads. Spread 0 holds page 1 on its right side only and
    /// the last spread holds the last page on its left side only.
    pub spreads: Vec<Spread>,
    #[serde(default)]
    pub cover: Option<Spread>,
    #[serde(default)]
    pub cover_basis: Option<CoverBasis>,
    #[serde(default)]
    pub layout: LayoutPrefs,
    #[serde(default)]
    pub export: ExportSettings,
}

impl Project {
    pub fn spread(&self, id: &str) -> Option<&Spread> {
        if let Some(c) = &self.cover {
            if c.id == id {
                return Some(c);
            }
        }
        self.spreads.iter().find(|s| s.id == id)
    }

    pub fn spread_mut(&mut self, id: &str) -> Option<&mut Spread> {
        if let Some(c) = &mut self.cover {
            if c.id == id {
                return Some(c);
            }
        }
        self.spreads.iter_mut().find(|s| s.id == id)
    }

    pub fn is_cover(&self, spread_id: &str) -> bool {
        self.cover.as_ref().map(|c| c.id == spread_id).unwrap_or(false)
    }

    pub fn all_spreads(&self) -> impl Iterator<Item = &Spread> {
        self.cover.iter().chain(self.spreads.iter())
    }

    pub fn all_spreads_mut(&mut self) -> impl Iterator<Item = &mut Spread> {
        self.cover.iter_mut().chain(self.spreads.iter_mut())
    }

    pub fn frame(&self, id: &str) -> Option<(&Spread, &Frame)> {
        self.all_spreads()
            .find_map(|s| s.frames.iter().find(|f| f.id == id).map(|f| (s, f)))
    }

    pub fn frame_mut(&mut self, id: &str) -> Option<&mut Frame> {
        self.all_spreads_mut().find_map(|s| s.frames.iter_mut().find(|f| f.id == id))
    }

    /// Spread id containing the given frame.
    pub fn spread_of_frame(&self, frame_id: &str) -> Option<String> {
        self.frame(frame_id).map(|(s, _)| s.id.clone())
    }

    /// Ids of photos placed anywhere in the book (including the cover).
    pub fn used_photo_ids(&self) -> std::collections::BTreeSet<String> {
        self.all_spreads()
            .flat_map(|s| s.frames.iter())
            .filter_map(|f| f.photo_id.clone())
            .collect()
    }

    /// Interior page count: spread 0 contributes 1 page, the last spread 1
    /// page and every other spread 2.
    pub fn page_count(&self) -> usize {
        match self.spreads.len() {
            0 => 0,
            1 => 1,
            n => 2 * n - 2,
        }
    }
}

/// Lightweight listing entry for the projects screen.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub target: Target,
    pub width: f64,
    pub height: f64,
    pub page_count: usize,
    pub photo_count: usize,
    pub updated_at: Timestamp,
    pub created_at: Timestamp,
    /// First placed photo (cover first), used as a thumbnail.
    pub preview_photo_id: Option<String>,
    pub product: Option<String>,
}

impl From<&Project> for ProjectSummary {
    fn from(p: &Project) -> Self {
        let preview = p
            .all_spreads()
            .flat_map(|s| s.frames.iter())
            .find_map(|f| f.photo_id.clone())
            .or_else(|| p.photo_ids.first().cloned());
        ProjectSummary {
            id: p.id.clone(),
            name: p.name.clone(),
            target: p.format.target,
            width: p.format.width,
            height: p.format.height,
            page_count: p.page_count(),
            photo_count: p.photo_ids.len(),
            updated_at: p.updated_at,
            created_at: p.created_at,
            preview_photo_id: preview,
            product: p.format.blurb.as_ref().map(|b| b.product.clone()),
        }
    }
}

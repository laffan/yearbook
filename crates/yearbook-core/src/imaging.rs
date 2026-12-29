//! Image decoding (with EXIF orientation), thumbnails and metadata.

use std::io::{BufReader, Cursor};
use std::path::Path;

use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage};

use crate::error::{Error, Result};

pub const THUMB_SIZE: u32 = 360;
pub const PREVIEW_SIZE: u32 = 1600;

pub const SUPPORTED_EXTENSIONS: &[&str] =
    &["jpg", "jpeg", "png", "webp", "tif", "tiff", "gif", "bmp", "heic", "heif"];

pub fn is_supported(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| SUPPORTED_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Decode an image file and apply its EXIF orientation.
pub fn decode_oriented(path: &Path) -> Result<DynamicImage> {
    let reader = ImageReader::open(path)
        .map_err(|e| Error::io(path, e))?
        .with_guessed_format()
        .map_err(|e| Error::io(path, e))?;
    let mut decoder = reader.into_decoder().map_err(|e| Error::image(path, e))?;
    let orientation = decoder.orientation().ok();
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| Error::image(path, e))?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }
    Ok(img)
}

/// Flatten any alpha onto white and convert to 8-bit RGB.
pub fn to_rgb_on_white(img: &DynamicImage) -> RgbImage {
    if !img.color().has_alpha() {
        return img.to_rgb8();
    }
    let rgba = img.to_rgba8();
    let mut out = RgbImage::new(rgba.width(), rgba.height());
    for (o, p) in out.pixels_mut().zip(rgba.pixels()) {
        let a = p[3] as u32;
        for c in 0..3 {
            o[c] = ((p[c] as u32 * a + 255 * (255 - a)) / 255) as u8;
        }
    }
    out
}

pub fn encode_jpeg(img: &RgbImage, quality: u8) -> Result<Vec<u8>> {
    let mut buf = Vec::new();
    let mut enc = JpegEncoder::new_with_quality(&mut buf, quality);
    enc.encode_image(img).map_err(|e| Error::msg(format!("jpeg encode failed: {e}")))?;
    Ok(buf)
}

/// Resize so the longest edge is at most `max` pixels.
pub fn fit_within(img: &DynamicImage, max: u32) -> DynamicImage {
    if img.width() <= max && img.height() <= max {
        img.clone()
    } else {
        img.resize(max, max, image::imageops::FilterType::Triangle)
    }
}

/// EXIF DateTimeOriginal as milliseconds since the epoch (taken as UTC).
pub fn exif_taken_at(path: &Path) -> Option<i64> {
    let file = std::fs::File::open(path).ok()?;
    let mut r = BufReader::new(file);
    let exif = exif::Reader::new().read_from_container(&mut r).ok()?;
    let field = exif
        .get_field(exif::Tag::DateTimeOriginal, exif::In::PRIMARY)
        .or_else(|| exif.get_field(exif::Tag::DateTime, exif::In::PRIMARY))?;
    if let exif::Value::Ascii(ref v) = field.value {
        let dt = exif::DateTime::from_ascii(v.first()?).ok()?;
        return Some(civil_to_ms(
            dt.year as i64,
            dt.month as i64,
            dt.day as i64,
            dt.hour as i64,
            dt.minute as i64,
            dt.second as i64,
        ));
    }
    None
}

/// Days-from-civil (Howard Hinnant) to avoid a date-time dependency.
fn civil_to_ms(y: i64, m: i64, d: i64, hh: i64, mm: i64, ss: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    ((days * 86400) + hh * 3600 + mm * 60 + ss) * 1000
}

/// FNV-1a 64-bit hash of a byte slice, hex encoded.
pub fn content_hash(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}-{:x}", bytes.len())
}

/// Convert HEIC/HEIF to JPEG with the system's decoder: the built-in `sips`
/// tool on macOS, ImageIO on iOS (which has no `sips` and cannot spawn
/// processes). Both keep the metadata, so EXIF dates and orientation survive.
#[allow(unused_variables)]
pub fn convert_heic(src: &Path, dst: &Path) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("/usr/bin/sips")
            .args(["-s", "format", "jpeg", "-s", "formatOptions", "95"])
            .arg(src)
            .arg("--out")
            .arg(dst)
            .status()
            .map_err(|e| Error::io(src, e))?;
        if status.success() {
            return Ok(());
        }
        return Err(Error::msg(format!("sips could not convert {}", src.display())));
    }
    #[cfg(target_os = "ios")]
    return convert_with_imageio(src, dst)
        .ok_or_else(|| Error::msg(format!("could not convert {} from HEIC", src.display())));
    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
    Err(Error::msg(format!(
        "HEIC/HEIF files are only supported on macOS and iPadOS (convert {} to JPEG first)",
        src.display()
    )))
}

#[cfg(target_os = "ios")]
fn convert_with_imageio(src: &Path, dst: &Path) -> Option<()> {
    use objc2_core_foundation::{CFString, CFURL};
    use objc2_image_io::{CGImageDestination, CGImageSource};

    let from = CFURL::from_file_path(src)?;
    let to = CFURL::from_file_path(dst)?;
    let jpeg = CFString::from_static_str("public.jpeg");
    // SAFETY: the URLs and type are valid for the calls; no options
    // dictionaries (whose value types ImageIO would trust) are passed.
    unsafe {
        let source = CGImageSource::with_url(&from, None)?;
        let dest = CGImageDestination::with_url(&to, &jpeg, 1, None)?;
        dest.add_image_from_source(&source, source.primary_image_index(), None);
        dest.finalize().then_some(())
    }
}

/// Decode a JPEG/PNG from memory (used for stored previews).
pub fn decode_bytes(bytes: &[u8]) -> Result<DynamicImage> {
    ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| Error::msg(e.to_string()))?
        .decode()
        .map_err(|e| Error::msg(e.to_string()))
}

#[cfg(test)]
mod tests {
    #[test]
    fn civil_dates() {
        assert_eq!(super::civil_to_ms(1970, 1, 1, 0, 0, 0), 0);
        assert_eq!(super::civil_to_ms(2000, 3, 1, 0, 0, 0), 951_868_800_000);
    }
}

//! A compact ICC v2 sRGB profile, generated in code so no third-party
//! profile has to be shipped. Used for ICCBased colour spaces and as the
//! PDF/X output intent.

fn s15f16(v: f64) -> [u8; 4] {
    ((v * 65536.0).round() as i32).to_be_bytes()
}

fn pad4(buf: &mut Vec<u8>) {
    while !buf.len().is_multiple_of(4) {
        buf.push(0);
    }
}

fn xyz_tag(x: f64, y: f64, z: f64) -> Vec<u8> {
    let mut v = b"XYZ \0\0\0\0".to_vec();
    v.extend(s15f16(x));
    v.extend(s15f16(y));
    v.extend(s15f16(z));
    v
}

fn desc_tag(text: &str) -> Vec<u8> {
    let mut v = b"desc\0\0\0\0".to_vec();
    v.extend(((text.len() + 1) as u32).to_be_bytes());
    v.extend(text.as_bytes());
    v.push(0);
    v.extend(0u32.to_be_bytes()); // unicode language code
    v.extend(0u32.to_be_bytes()); // unicode count
    v.extend(0u16.to_be_bytes()); // scriptcode code
    v.push(0); // scriptcode count
    v.extend([0u8; 67]);
    v
}

fn text_tag(text: &str) -> Vec<u8> {
    let mut v = b"text\0\0\0\0".to_vec();
    v.extend(text.as_bytes());
    v.push(0);
    v
}

fn trc_tag() -> Vec<u8> {
    const N: usize = 1024;
    let mut v = b"curv\0\0\0\0".to_vec();
    v.extend((N as u32).to_be_bytes());
    for i in 0..N {
        let c = i as f64 / (N - 1) as f64;
        let lin = if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) };
        v.extend(((lin * 65535.0).round() as u16).to_be_bytes());
    }
    v
}

/// Build the profile bytes.
pub fn srgb_profile() -> Vec<u8> {
    let trc = trc_tag();
    let tags: Vec<([u8; 4], Vec<u8>)> = vec![
        (*b"desc", desc_tag("sRGB IEC61966-2.1")),
        (*b"cprt", text_tag("No copyright, use freely")),
        (*b"wtpt", xyz_tag(0.9642, 1.0, 0.8249)),
        (*b"rXYZ", xyz_tag(0.4360747, 0.2225045, 0.0139322)),
        (*b"gXYZ", xyz_tag(0.3850649, 0.7168786, 0.0971045)),
        (*b"bXYZ", xyz_tag(0.1430804, 0.0606169, 0.7141733)),
        (*b"rTRC", trc.clone()),
        (*b"gTRC", Vec::new()), // shares rTRC data
        (*b"bTRC", Vec::new()),
    ];

    let header_len = 128;
    let table_len = 4 + 12 * tags.len();
    let mut data = Vec::new();
    let mut entries = Vec::new();
    let mut trc_entry = (0u32, 0u32);
    for (sig, body) in &tags {
        if body.is_empty() {
            entries.push((*sig, trc_entry.0, trc_entry.1));
            continue;
        }
        pad4(&mut data);
        let off = (header_len + table_len + data.len()) as u32;
        data.extend(body);
        let entry = (*sig, off, body.len() as u32);
        if sig == b"rTRC" {
            trc_entry = (off, body.len() as u32);
        }
        entries.push(entry);
    }
    pad4(&mut data);
    let total = header_len + table_len + data.len();

    let mut out = Vec::with_capacity(total);
    out.extend((total as u32).to_be_bytes());
    out.extend([0u8; 4]); // preferred CMM
    out.extend([0x02, 0x10, 0x00, 0x00]); // version 2.1
    out.extend(b"mntr");
    out.extend(b"RGB ");
    out.extend(b"XYZ ");
    for v in [2026u16, 1, 1, 0, 0, 0] {
        out.extend(v.to_be_bytes());
    }
    out.extend(b"acsp");
    out.extend([0u8; 4]); // platform
    out.extend([0u8; 4]); // flags
    out.extend([0u8; 4]); // manufacturer
    out.extend([0u8; 4]); // model
    out.extend([0u8; 8]); // attributes
    out.extend(0u32.to_be_bytes()); // perceptual intent
    out.extend(s15f16(0.9642));
    out.extend(s15f16(1.0));
    out.extend(s15f16(0.8249));
    out.extend([0u8; 4]); // creator
    out.extend([0u8; 44]); // profile id + reserved
    debug_assert_eq!(out.len(), 128);
    out.extend((tags.len() as u32).to_be_bytes());
    for (sig, off, len) in entries {
        out.extend(sig);
        out.extend(off.to_be_bytes());
        out.extend(len.to_be_bytes());
    }
    out.extend(data);
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn profile_header_is_consistent() {
        let p = super::srgb_profile();
        let len = u32::from_be_bytes([p[0], p[1], p[2], p[3]]) as usize;
        assert_eq!(len, p.len());
        assert_eq!(&p[36..40], b"acsp");
        assert_eq!(p.len() % 4, 0);
    }
}

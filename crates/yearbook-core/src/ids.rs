//! Short random identifiers, e.g. `f_3k9x2m7q`. Prefixes make ids readable
//! for people and agents: `pr_` project, `al_` album, `ph_` photo,
//! `s_` spread, `f_` frame.

const ALPHABET: &[u8] = b"0123456789abcdefghijkmnpqrstuvwxyz";

pub fn new_id(prefix: &str) -> String {
    new_id_len(prefix, 8)
}

pub fn new_id_len(prefix: &str, len: usize) -> String {
    let mut bytes = vec![0u8; len];
    if getrandom::fill(&mut bytes).is_err() {
        // Extremely unlikely; fall back to time-based entropy.
        let t = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = (t >> ((i * 7) % 120)) as u8 ^ (i as u8).wrapping_mul(31);
        }
    }
    let mut s = String::with_capacity(prefix.len() + 1 + len);
    s.push_str(prefix);
    s.push('_');
    for b in bytes {
        s.push(ALPHABET[(b as usize) % ALPHABET.len()] as char);
    }
    s
}

#[cfg(test)]
mod tests {
    #[test]
    fn ids_are_prefixed_and_distinct() {
        let a = super::new_id("f");
        let b = super::new_id("f");
        assert!(a.starts_with("f_"));
        assert_eq!(a.len(), 10);
        assert_ne!(a, b);
    }
}

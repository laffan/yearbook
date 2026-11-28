fn main() {
    let out = std::env::args().nth(1).expect("output path");
    std::fs::write(out, yearbook_core::pdf::icc::srgb_profile()).unwrap();
}

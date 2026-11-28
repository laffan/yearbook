# Bundled fonts

These fonts are embedded in the app (UI rendering) and in the Rust core (PDF
embedding and previews) so text looks and breaks identically everywhere. All
are licensed under the SIL Open Font License 1.1 (see the `OFL-*.txt` files,
which carry each family's copyright notice). Static instances were obtained
from Google Fonts.

| Family | Styles | License file |
| --- | --- | --- |
| Lato | Regular, Bold, Italic, Bold Italic | OFL-Lato.txt |
| Libre Baskerville | Regular, Bold, Italic | OFL-LibreBaskerville.txt |
| Playfair Display | Regular, Bold, Italic, Bold Italic | OFL-PlayfairDisplay.txt |
| Caveat | Regular, Bold | OFL-Caveat.txt |
| Courier Prime | Regular, Bold, Italic, Bold Italic | OFL-CourierPrime.txt |

To add a family, drop its static TTFs here and register them in
`crates/yearbook-core/src/text.rs` and `src/lib/fonts.ts`.

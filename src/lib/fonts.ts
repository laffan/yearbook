// Bundled fonts (assets/fonts), mirrored from crates/yearbook-core/src/text.rs.

import latoR from "../../assets/fonts/Lato-Regular.ttf?url";
import latoB from "../../assets/fonts/Lato-Bold.ttf?url";
import latoI from "../../assets/fonts/Lato-Italic.ttf?url";
import latoBI from "../../assets/fonts/Lato-BoldItalic.ttf?url";
import baskR from "../../assets/fonts/LibreBaskerville-Regular.ttf?url";
import baskB from "../../assets/fonts/LibreBaskerville-Bold.ttf?url";
import baskI from "../../assets/fonts/LibreBaskerville-Italic.ttf?url";
import playR from "../../assets/fonts/PlayfairDisplay-Regular.ttf?url";
import playB from "../../assets/fonts/PlayfairDisplay-Bold.ttf?url";
import playI from "../../assets/fonts/PlayfairDisplay-Italic.ttf?url";
import playBI from "../../assets/fonts/PlayfairDisplay-BoldItalic.ttf?url";
import cavR from "../../assets/fonts/Caveat-Regular.ttf?url";
import cavB from "../../assets/fonts/Caveat-Bold.ttf?url";
import courR from "../../assets/fonts/CourierPrime-Regular.ttf?url";
import courB from "../../assets/fonts/CourierPrime-Bold.ttf?url";
import courI from "../../assets/fonts/CourierPrime-Italic.ttf?url";
import courBI from "../../assets/fonts/CourierPrime-BoldItalic.ttf?url";
import { layoutText, parseTtf, type FontMetrics, type Line } from "./text";
import type { TextContent } from "./types";

export const FAMILIES = [
  { id: "lato", name: "Lato", category: "Sans serif" },
  { id: "libre-baskerville", name: "Libre Baskerville", category: "Serif" },
  { id: "playfair-display", name: "Playfair Display", category: "Display" },
  { id: "caveat", name: "Caveat", category: "Handwriting" },
  { id: "courier-prime", name: "Courier Prime", category: "Typewriter" },
] as const;

interface FontFile {
  family: string;
  bold: boolean;
  italic: boolean;
  url: string;
}

const FILES: FontFile[] = [
  { family: "lato", bold: false, italic: false, url: latoR },
  { family: "lato", bold: true, italic: false, url: latoB },
  { family: "lato", bold: false, italic: true, url: latoI },
  { family: "lato", bold: true, italic: true, url: latoBI },
  { family: "libre-baskerville", bold: false, italic: false, url: baskR },
  { family: "libre-baskerville", bold: true, italic: false, url: baskB },
  { family: "libre-baskerville", bold: false, italic: true, url: baskI },
  { family: "playfair-display", bold: false, italic: false, url: playR },
  { family: "playfair-display", bold: true, italic: false, url: playB },
  { family: "playfair-display", bold: false, italic: true, url: playI },
  { family: "playfair-display", bold: true, italic: true, url: playBI },
  { family: "caveat", bold: false, italic: false, url: cavR },
  { family: "caveat", bold: true, italic: false, url: cavB },
  { family: "courier-prime", bold: false, italic: false, url: courR },
  { family: "courier-prime", bold: true, italic: false, url: courB },
  { family: "courier-prime", bold: false, italic: true, url: courI },
  { family: "courier-prime", bold: true, italic: true, url: courBI },
];

const metrics: (FontMetrics | null)[] = FILES.map(() => null);

/** Same fallback rule as `text::font_index` (last best match wins). */
export function fontIndex(family: string, bold: boolean, italic: boolean): number {
  const fam = FAMILIES.some((f) => f.id === family) ? family : "lato";
  let best = -1;
  let bestScore = -1;
  FILES.forEach((f, i) => {
    if (f.family !== fam) return;
    const score = (f.bold === bold ? 2 : 0) + (f.italic === italic ? 1 : 0);
    if (score >= bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best < 0 ? 0 : best;
}

/** CSS font family for a bundled face (each file registered separately). */
export function cssFont(t: Pick<TextContent, "font" | "bold" | "italic">): string {
  return `"YB-${fontIndex(t.font, t.bold, t.italic)}"`;
}

let loading: Promise<void> | null = null;

/** Fetch, parse and register all bundled fonts. */
export function loadFonts(): Promise<void> {
  if (!loading) {
    loading = Promise.all(
      FILES.map(async (f, i) => {
        const buf = await (await fetch(f.url)).arrayBuffer();
        metrics[i] = parseTtf(buf);
        // Each file gets its own family name so the browser never
        // synthesises bold/italic or substitutes another face.
        const face = new FontFace(`YB-${i}`, buf);
        await face.load();
        document.fonts.add(face);
      }),
    ).then(() => undefined);
  }
  return loading;
}

export function layout(t: TextContent, boxW: number): Line[] {
  const m = metrics[fontIndex(t.font, t.bold, t.italic)];
  if (!m) return [];
  return layoutText(m, t, boxW);
}

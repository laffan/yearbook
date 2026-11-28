// Text layout mirrored from crates/yearbook-core/src/text.rs.
// Both sides use the bundled fonts' own advance widths (no kerning, no
// ligatures) and hhea ascender/descender, so line breaks and baselines
// match between the editor and the exported PDF. Change both together.

import type { TextContent } from "./types";

export interface FontMetrics {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  cmap: Map<number, number>;
  advances: number[];
}

/** Minimal TrueType parser: head, hhea, maxp, hmtx and cmap (formats 4 and 12). */
export function parseTtf(buf: ArrayBuffer): FontMetrics {
  const v = new DataView(buf);
  const numTables = v.getUint16(4);
  const tables = new Map<string, number>();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(v.getUint8(rec), v.getUint8(rec + 1), v.getUint8(rec + 2), v.getUint8(rec + 3));
    tables.set(tag, v.getUint32(rec + 8));
  }
  const table = (t: string) => {
    const o = tables.get(t);
    if (o === undefined) throw new Error(`font lacks ${t} table`);
    return o;
  };
  const head = table("head");
  const hhea = table("hhea");
  const maxp = table("maxp");
  const hmtx = table("hmtx");
  const unitsPerEm = v.getUint16(head + 18);
  const ascender = v.getInt16(hhea + 4);
  const descender = v.getInt16(hhea + 6);
  const numHMetrics = v.getUint16(hhea + 34);
  const numGlyphs = v.getUint16(maxp + 4);
  const advances: number[] = new Array(numGlyphs);
  let last = 0;
  for (let g = 0; g < numGlyphs; g++) {
    if (g < numHMetrics) last = v.getUint16(hmtx + g * 4);
    advances[g] = last;
  }

  const cmap = new Map<number, number>();
  const cm = table("cmap");
  const n = v.getUint16(cm + 2);
  for (let i = 0; i < n; i++) {
    const rec = cm + 4 + i * 8;
    const platform = v.getUint16(rec);
    const encoding = v.getUint16(rec + 2);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    const sub = cm + v.getUint32(rec + 4);
    const format = v.getUint16(sub);
    if (format === 4) {
      const segX2 = v.getUint16(sub + 6);
      const ends = sub + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = v.getUint16(ends + s * 2);
        const start = v.getUint16(starts + s * 2);
        const delta = v.getInt16(deltas + s * 2);
        const rangeOff = v.getUint16(ranges + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g: number;
          if (rangeOff === 0) g = (c + delta) & 0xffff;
          else {
            const addr = ranges + s * 2 + rangeOff + 2 * (c - start);
            g = v.getUint16(addr);
            if (g !== 0) g = (g + delta) & 0xffff;
          }
          if (g !== 0 && !cmap.has(c)) cmap.set(c, g);
        }
      }
    } else if (format === 12) {
      const groups = v.getUint32(sub + 12);
      for (let gi = 0; gi < groups; gi++) {
        const o = sub + 16 + gi * 12;
        const startChar = v.getUint32(o);
        const endChar = v.getUint32(o + 4);
        const startGlyph = v.getUint32(o + 8);
        for (let c = startChar; c <= endChar; c++) {
          if (!cmap.has(c)) cmap.set(c, startGlyph + (c - startChar));
        }
      }
    }
  }
  return { unitsPerEm, ascender, descender, cmap, advances };
}

export interface Line {
  text: string;
  x: number;
  baseline: number;
  width: number;
}

function textWidth(m: FontMetrics, s: string, size: number): number {
  const k = size / m.unitsPerEm;
  let w = 0;
  for (const c of s) w += (m.advances[m.cmap.get(c.codePointAt(0)!) ?? 0] ?? 0) * k;
  return w;
}

/** Same greedy algorithm as `text::layout` in Rust. */
export function layoutText(m: FontMetrics, t: TextContent, boxW: number): Line[] {
  const size = Math.max(0.1, t.size);
  const maxW = Math.max(1, boxW) + 1e-6;
  const raw: string[] = [];
  for (const para of t.text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const cand = line === "" ? word : `${line} ${word}`;
      if (textWidth(m, cand, size) <= maxW) {
        line = cand;
        continue;
      }
      if (line !== "") {
        raw.push(line);
        line = "";
      }
      let chunk = "";
      for (const c of word) {
        const next = chunk + c;
        if (chunk !== "" && textWidth(m, next, size) > maxW) {
          raw.push(chunk);
          chunk = c;
        } else {
          chunk = next;
        }
      }
      line = chunk;
    }
    raw.push(line);
  }
  const k = size / m.unitsPerEm;
  const asc = m.ascender * k;
  const desc = m.descender * k;
  const lh = size * t.lineHeight;
  const half = (lh - (asc - desc)) / 2;
  return raw.map((text, i) => {
    const width = textWidth(m, text.replace(/ +$/, ""), size);
    const x = t.align === "left" ? 0 : t.align === "center" ? (boxW - width) / 2 : boxW - width;
    return { text, x, baseline: half + asc + i * lh, width };
  });
}

/** Height needed to show all lines. */
export function textHeight(lines: Line[], t: TextContent): number {
  return Math.max(1, lines.length) * t.size * t.lineHeight;
}

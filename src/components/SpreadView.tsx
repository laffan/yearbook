// Static rendering of a spread (or the cover) at a given scale. Used by the
// editor canvas and by the spread navigator thumbnails.

import { memo } from "react";
import { previewUrl, thumbUrl } from "../lib/api";
import { cssFont, layout } from "../lib/fonts";
import { activeSides, imageScale, pageBleed } from "../lib/geometry";
import type { CoverGeom, Format, Frame, Photo, Spread, TextContent } from "../lib/types";

/** Text box content rendered as SVG with explicit baselines (matches the PDF). */
export const TextBox = memo(function TextBox({ text, w, h, scale }: { text: TextContent; w: number; h: number; scale: number }) {
  const lines = layout(text, w);
  return (
    <svg className="text-svg" width={w * scale} height={h * scale} viewBox={`0 0 ${w} ${h}`} aria-label={text.text}>
      {lines.map((l, i) =>
        l.text ? (
          <text
            key={i}
            x={l.x}
            y={l.baseline}
            fill={text.color}
            style={{ fontFamily: cssFont(text), fontSize: text.size }}
          >
            {l.text}
          </text>
        ) : null,
      )}
    </svg>
  );
});

export interface SpreadGeometry {
  /** trim size of the canvas (pt) */
  w: number;
  h: number;
  /** bleed (pt) drawn around the trim */
  bleed: number;
  /** printed areas in spread coordinates (trim + bleed); side is null for covers */
  printed: { x: number; y: number; w: number; h: number; side: "left" | "right" | null }[];
  /** non-printing halves (inside covers) */
  inactive: { x: number; y: number; w: number; h: number; label: string }[];
  cover: CoverGeom | null;
}

export function spreadGeometry(
  format: Format,
  spreadCount: number,
  index: number,
  cover: CoverGeom | null,
  isCover: boolean,
): SpreadGeometry {
  if (isCover && cover) {
    const b = cover.bleed;
    return {
      w: cover.width,
      h: cover.height,
      bleed: b,
      printed: [{ x: -b, y: -b, w: cover.width + 2 * b, h: cover.height + 2 * b, side: null }],
      inactive: [],
      cover,
    };
  }
  const sides = activeSides(spreadCount, index);
  const inactive = (["left", "right"] as const)
    .filter((s) => !sides.includes(s))
    .map((s) => ({
      x: s === "left" ? 0 : format.width,
      y: 0,
      w: format.width,
      h: format.height,
      label: s === "left" ? "Inside front cover" : "Inside back cover",
    }));
  return {
    w: format.width * 2,
    h: format.height,
    bleed: format.bleed,
    printed: sides.map((s) => ({ ...pageBleed(format, s), side: s })),
    inactive,
    cover: null,
  };
}

export const FrameImage = memo(function FrameImage({
  frame,
  photo,
  scale,
  quality,
}: {
  frame: Frame;
  photo: Photo | undefined;
  scale: number;
  quality: "thumb" | "preview";
}) {
  if (!frame.photoId) return null;
  if (!photo) return <div className="frame-missing">Missing photo</div>;
  const k = imageScale(frame, photo.width, photo.height);
  const iw = photo.width * k * scale;
  const ih = photo.height * k * scale;
  const cx = (frame.w / 2 + frame.crop.x * frame.w) * scale;
  const cy = (frame.h / 2 + frame.crop.y * frame.h) * scale;
  return (
    <img
      className="frame-img"
      src={quality === "thumb" ? thumbUrl(photo.id) : previewUrl(photo.id)}
      alt=""
      draggable={false}
      style={{
        width: iw,
        height: ih,
        left: cx - iw / 2,
        top: cy - ih / 2,
        transform: frame.crop.rotation ? `rotate(${frame.crop.rotation}deg)` : undefined,
      }}
    />
  );
});

/** Renders the page paper, background and frames. Children are drawn on top (in spread pt space). */
export function SpreadView({
  spread,
  geom,
  scale,
  photos,
  quality,
  frames,
  renderFrame,
  className,
}: {
  spread: Spread;
  geom: SpreadGeometry;
  scale: number;
  photos: Map<string, Photo>;
  quality: "thumb" | "preview";
  /** optional override of frame geometry (drafts during gestures) */
  frames?: Frame[];
  renderFrame?: (f: Frame, index: number) => React.ReactNode;
  className?: string;
}) {
  const pad = geom.bleed;
  const W = (geom.w + 2 * pad) * scale;
  const H = (geom.h + 2 * pad) * scale;
  const bgFor = (side: "left" | "right" | null) =>
    (side === "left" ? spread.backgroundLeft : side === "right" ? spread.backgroundRight : null) ?? spread.background ?? "#ffffff";
  const list = frames ?? spread.frames;
  return (
    <div className={`spread-view ${className ?? ""}`} style={{ width: W, height: H }}>
      <div className="spread-origin" style={{ left: pad * scale, top: pad * scale }}>
        {geom.printed.map((r, i) => (
          <div
            key={i}
            className="paper"
            style={{ left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale, background: bgFor(r.side) }}
          />
        ))}
        {list.map((f, i) =>
          renderFrame ? (
            renderFrame(f, i)
          ) : (
            <div
              key={f.id}
              className={`frame ${f.text ? "text" : f.photoId ? "" : "empty"}`}
              style={{
                left: f.x * scale,
                top: f.y * scale,
                width: f.w * scale,
                height: f.h * scale,
                transform: f.rotation ? `rotate(${f.rotation}deg)` : undefined,
              }}
            >
              {f.text ? (
                <TextBox text={f.text} w={f.w} h={f.h} scale={scale} />
              ) : (
                <div className="frame-clip">
                  <FrameImage frame={f} photo={f.photoId ? photos.get(f.photoId) : undefined} scale={scale} quality={quality} />
                </div>
              )}
            </div>
          ),
        )}
        {/* Non-printing areas are drawn above frames so overhanging content is visibly hidden. */}
        {geom.inactive.map((r, i) => (
          <div
            key={`in${i}`}
            className="inactive-half"
            style={{ left: r.x * scale - (r.x === 0 ? pad * scale : 0), top: -pad * scale, width: (r.w + pad) * scale, height: (r.h + 2 * pad) * scale }}
          >
            {scale > 0.3 && <span>{r.label}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

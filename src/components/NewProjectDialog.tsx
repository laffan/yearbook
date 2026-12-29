import { useMemo, useState } from "react";
import { call } from "../lib/api";
import { explain } from "../lib/errors";
import { fmtLength, fromPt, toPt, type Units } from "../lib/geometry";
import type { CoverKind, Project, Target } from "../lib/types";
import { useStore } from "../store";
import { Icon, Modal, Segmented } from "./ui";

export const COVER_LABELS: Record<CoverKind, string> = {
  softcover: "Softcover",
  dustJacket: "Hardcover, dust jacket",
  imageWrap: "Hardcover, ImageWrap",
  wrap: "Wrap-around cover",
};

const DIY_PRESETS: { id: string; label: string; w: number; h: number }[] = [
  { id: "half-letter", label: "Half letter 5.5 × 8.5 in", w: 396, h: 612 },
  { id: "a5", label: "A5 148 × 210 mm", w: 419.53, h: 595.28 },
  { id: "6x9", label: "6 × 9 in", w: 432, h: 648 },
  { id: "8x8", label: "8 × 8 in square", w: 576, h: 576 },
  { id: "8x10", label: "8 × 10 in", w: 576, h: 720 },
  { id: "10x8", label: "10 × 8 in landscape", w: 720, h: 576 },
  { id: "a4", label: "A4 210 × 297 mm", w: 595.28, h: 841.89 },
  { id: "custom", label: "Custom…", w: 0, h: 0 },
];

export function NewProjectDialog({ onClose }: { onClose: () => void }) {
  const { blurb, library, units, setUnits, openProject, toast } = useStore();
  const [name, setName] = useState("");
  const [target, setTarget] = useState<Target>("blurb");
  const [productId, setProductId] = useState("standard_landscape");
  const product = blurb?.products.find((p) => p.id === productId);
  const [cover, setCover] = useState<CoverKind>("imageWrap");
  const [paper, setPaper] = useState("standard");
  const [preset, setPreset] = useState("half-letter");
  const [w, setW] = useState(396);
  const [h, setH] = useState(612);
  const [bleedPt, setBleedPt] = useState(9);
  const [pages, setPages] = useState(20);
  const [withCover, setWithCover] = useState(false);
  const [albumId, setAlbumId] = useState<string>(library.albums[0]?.id ?? "");
  const [creating, setCreating] = useState(false);

  const coverChoice: CoverKind = product && !product.covers.includes(cover) ? product.covers[0] : cover;
  const paperChoice = product && !product.papers.includes(paper) ? product.papers[0] : paper;
  const paperInfo = blurb?.papers.find((p) => p.id === paperChoice);
  const maxPages = Math.min(product?.maxPages ?? 440, paperInfo?.maxPages ?? 440);
  const minPages = product?.minPages ?? 20;

  const groups = useMemo(() => {
    const g = new Map<string, typeof blurb extends null ? never : NonNullable<typeof blurb>["products"]>();
    for (const p of blurb?.products ?? []) {
      g.set(p.category, [...(g.get(p.category) ?? []), p]);
    }
    return g;
  }, [blurb]);

  async function create() {
    setCreating(true);
    try {
      const req =
        target === "blurb"
          ? { name, target, product: productId, cover: coverChoice, paper: paperChoice, pages: Math.max(minPages, Math.min(maxPages, pages)) }
          : { name, target, width: w, height: h, bleed: bleedPt, pages, withCover };
      const project = await call<Project>("project.create", { ...req, albumId: albumId || undefined });
      onClose();
      await openProject(project.id);
    } catch (e) {
      toast(explain(e), "error");
      setCreating(false);
    }
  }

  const dim = (pt: number) => fromPt(pt, units).toFixed(units === "mm" ? 1 : 3).replace(/\.?0+$/, "");

  return (
    <Modal
      title="New Book"
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={creating || (target === "diy" && (w < 72 || h < 72))} onClick={create}>
            Create Book
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field span2">
          <span>Name</span>
          <input className="text-input" autoFocus placeholder="Summer 2026" value={name} onChange={(e) => setName(e.target.value)} />
        </label>

        <div className="field span2">
          <span>Printing</span>
          <div className="choice-cards">
            <button aria-pressed={target === "blurb"} className={`choice ${target === "blurb" ? "on" : ""}`} onClick={() => { setTarget("blurb"); setPages(Math.max(pages, 20)); }}>
              <strong>Blurb</strong>
              <small>Upload-ready interior and cover PDFs for blurb.com (PDF to Book).</small>
            </button>
            <button aria-pressed={target === "diy"} className={`choice ${target === "diy" ? "on" : ""}`} onClick={() => { setTarget("diy"); setPages(16); }}>
              <strong>Print it yourself</strong>
              <small>Any size. Exports imposed signatures with crop and fold marks for home binding.</small>
            </button>
          </div>
        </div>

        {target === "blurb" && blurb && (
          <>
            <div className="field span2">
              <span>Size</span>
              {[...groups.entries()].map(([cat, list]) => (
                <div key={cat} className="size-group">
                  <div className="size-group-label">{cat === "photo" ? "Photo books" : cat === "trade" ? "Trade books" : "Magazine"}</div>
                  <div className="size-options">
                    {list.map((p) => (
                      <button key={p.id} aria-pressed={productId === p.id} className={`size-option ${productId === p.id ? "on" : ""}`} onClick={() => setProductId(p.id)}>
                        <span
                          className="size-swatch"
                          style={p.trimW >= p.trimH ? { width: 26, height: (26 * p.trimH) / p.trimW } : { width: (26 * p.trimW) / p.trimH, height: 26 }}
                        />
                        <span>{p.name}</span>
                        <small>
                          trim {fmtLength(p.trimW, units, 3)} × {fmtLength(p.trimH, units, 3)}
                        </small>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <label className="field">
              <span>Cover</span>
              <select value={coverChoice} onChange={(e) => setCover(e.target.value as CoverKind)}>
                {product?.covers.map((c) => (
                  <option key={c} value={c}>
                    {COVER_LABELS[c]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Paper</span>
              <select value={paperChoice} onChange={(e) => setPaper(e.target.value)}>
                {product?.papers.map((id) => (
                  <option key={id} value={id}>
                    {blurb.papers.find((p) => p.id === id)?.name ?? id}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Pages to start with</span>
              <input
                type="number"
                className="text-input"
                min={minPages}
                max={maxPages}
                step={2}
                value={pages}
                onChange={(e) => setPages(Number(e.target.value))}
              />
              <small className="hint">
                Blurb accepts {minPages}–{maxPages} pages for this size and paper. You can add or remove spreads later.
              </small>
            </label>
          </>
        )}

        {target === "diy" && (
          <>
            <label className="field span2">
              <span>Page size</span>
              <select
                value={preset}
                onChange={(e) => {
                  const p = DIY_PRESETS.find((x) => x.id === e.target.value)!;
                  setPreset(p.id);
                  if (p.w) {
                    setW(p.w);
                    setH(p.h);
                  }
                }}
              >
                {DIY_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Width ({units})</span>
              <input type="number" className="text-input" step={units === "mm" ? 1 : 0.125} value={dim(w)}
                onChange={(e) => { setPreset("custom"); setW(toPt(Number(e.target.value), units)); }} />
            </label>
            <label className="field">
              <span>Height ({units})</span>
              <input type="number" className="text-input" step={units === "mm" ? 1 : 0.125} value={dim(h)}
                onChange={(e) => { setPreset("custom"); setH(toPt(Number(e.target.value), units)); }} />
            </label>
            <label className="field">
              <span>Bleed ({units})</span>
              <input type="number" className="text-input" min={0} step={units === "mm" ? 0.5 : 0.0625} value={dim(bleedPt)}
                onChange={(e) => setBleedPt(toPt(Number(e.target.value), units))} />
            </label>
            <label className="field">
              <span>Pages to start with</span>
              <input type="number" className="text-input" min={4} step={4} value={pages} onChange={(e) => setPages(Number(e.target.value))} />
              <small className="hint">Signatures need multiples of 4 pages; extra blank pages are added on export.</small>
            </label>
            <label className="check span2">
              <input type="checkbox" checked={withCover} onChange={(e) => setWithCover(e.target.checked)} />
              Separate wrap-around cover (back, spine, front)
            </label>
          </>
        )}

        <label className="field">
          <span>Start with photos from</span>
          <select value={albumId} onChange={(e) => setAlbumId(e.target.value)}>
            <option value="">No album (add photos later)</option>
            {library.albums.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.photoIds.length})
              </option>
            ))}
          </select>
        </label>
        <div className="field">
          <span>Units</span>
          <Segmented<Units>
            label="Units"
            value={units}
            onChange={setUnits}
            options={[
              { value: "in", label: "inches" },
              { value: "mm", label: "mm" },
            ]}
          />
        </div>
      </div>
      {library.albums.length === 0 && (
        <p className="hint">
          <Icon name="image" size={14} /> You can make the book now and import photos later.
        </p>
      )}
    </Modal>
  );
}

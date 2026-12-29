import { useEffect, useRef, useState } from "react";
import { chooseExportFolder, exportedFileUrl, exportPdf, isTauri, revealFile, shareFiles } from "../lib/api";
import { explain } from "../lib/errors";
import { useLayer } from "../lib/layers";
import { isIPad } from "../lib/platform";
import { fmtLength, fromPt, toPt } from "../lib/geometry";
import type { CoverKind, DiySettings, ExportReport } from "../lib/types";
import { useStore } from "../store";
import { COVER_LABELS } from "./NewProjectDialog";
import { Icon, Segmented } from "./ui";

const PAPERS: { id: string; label: string }[] = [
  { id: "auto", label: "Fit to content" },
  { id: "letter", label: "US Letter (8.5 × 11 in)" },
  { id: "legal", label: "US Legal (8.5 × 14 in)" },
  { id: "tabloid", label: "Tabloid (11 × 17 in)" },
  { id: "a5", label: "A5" },
  { id: "a4", label: "A4" },
  { id: "a3", label: "A3" },
  { id: "custom", label: "Custom…" },
];

export function ExportPanel({ onClose }: { onClose: () => void }) {
  const { project, info, units, apply, blurb, setBusy, toast } = useStore();
  const [target, setTarget] = useState<"blurb" | "diy">(project?.format.target ?? "blurb");
  const [report, setReport] = useState<ExportReport | null>(null);
  const [running, setRunning] = useState(false);

  const ref = useRef<HTMLDivElement>(null);
  useLayer(onClose, { ref });

  // The result appears below the button, past the end of a tall panel.
  const reportRef = useRef<HTMLDivElement>(null);
  useEffect(() => reportRef.current?.scrollIntoView({ block: "nearest" }), [report]);

  if (!project || !info) return null;
  const diy = project.export.diy;
  const setDiy = (patch: Partial<DiySettings>) => apply([{ op: "setExport", diy: { ...diy, ...patch } }]);
  const isBlurbProject = project.format.target === "blurb";
  const b = project.format.blurb;
  const product = blurb?.products.find((p) => p.id === b?.product);

  async function run() {
    if (!project) return;
    setRunning(true);
    try {
      const outDir = await chooseExportFolder();
      if (outDir === null) return; // cancelled
      setReport(null);
      setBusy({ message: "Preparing PDF…", progress: 0 });
      const r = await exportPdf(project.id, target, outDir, (f, m) => setBusy({ message: m, progress: f }));
      setReport(r);
      toast(`Exported ${r.files.length} PDF${r.files.length === 1 ? "" : "s"}`, "success");
    } catch (e) {
      toast(`The PDFs were not made. ${explain(e)}`, "error");
    } finally {
      setBusy(null);
      setRunning(false);
    }
  }

  const plan = info.diy;
  const num = (pt: number, digits = 3) => Number(fromPt(pt, units).toFixed(units === "mm" ? 1 : digits));

  return (
    <div className="export-panel" ref={ref} role="dialog" aria-label="Export" tabIndex={-1} data-layer>
      <header>
        <h2>Export</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="x" />
        </button>
      </header>
      {isBlurbProject && (
        <Segmented
          label="Print with"
          value={target}
          onChange={(v) => {
            setTarget(v);
            setReport(null);
          }}
          options={[
            { value: "blurb", label: "Blurb" },
            { value: "diy", label: "Print It Yourself" },
          ]}
        />
      )}

      {target === "blurb" && b && product && (
        <div className="export-body">
          <dl className="spec">
            <dt>Book</dt>
            <dd>{product.name}</dd>
            <dt>Trim</dt>
            <dd>
              {fmtLength(product.trimW, units)} × {fmtLength(product.trimH, units)}
            </dd>
            <dt>Page PDF</dt>
            <dd>
              {info.blurb?.pagePdfIn[0].toFixed(3)} × {info.blurb?.pagePdfIn[1].toFixed(3)} in (0.125 in bleed top, bottom, outside)
            </dd>
            <dt>Pages</dt>
            <dd className={info.issues.length ? "bad" : ""}>
              {info.pageCount} (Blurb: {info.blurb?.minPages}–{info.blurb?.maxPages})
            </dd>
            {info.blurb?.cover && (
              <>
                <dt>Cover PDF</dt>
                <dd>
                  {info.blurb.cover.pdfWIn.toFixed(3)} × {info.blurb.cover.pdfHIn.toFixed(3)} in · spine {info.blurb.cover.spineIn.toFixed(3)} in
                  {info.blurb.spineApproximate && <em> (approximate — check Blurb's calculator)</em>}
                </dd>
              </>
            )}
            <dt>Resolution</dt>
            <dd>{project.export.blurb.dpi} dpi, PDF/X-3, sRGB</dd>
          </dl>
          <label className="field">
            <span>Cover</span>
            <select value={b.cover} onChange={(e) => apply([{ op: "setBlurbOptions", cover: e.target.value as CoverKind }])}>
              {product.covers.map((c) => (
                <option key={c} value={c}>
                  {COVER_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Paper</span>
            <select value={b.paper} onChange={(e) => apply([{ op: "setBlurbOptions", paper: e.target.value }])}>
              {product.papers.map((id) => (
                <option key={id} value={id}>
                  {blurb?.papers.find((p) => p.id === id)?.name ?? id}
                </option>
              ))}
            </select>
          </label>
          {info.issues.map((i) => (
            <p key={i} className="issue">
              {i}
            </p>
          ))}
          <p className="hint">
            Creates <code>interior.pdf</code> and <code>cover.pdf</code> for Blurb's “PDF to Book” upload. Sizes come from
            Blurb's specification calculator; verify against it before ordering.
          </p>
        </div>
      )}

      {target === "diy" && (
        <div className="export-body">
          <div className="field">
            <span>Layout</span>
            <Segmented
              label="Layout"
              value={diy.imposition}
              onChange={(v) => setDiy({ imposition: v })}
              options={[
                { value: "signatures", label: "Signatures (folded)" },
                { value: "single", label: "Single pages" },
              ]}
            />
          </div>
          {diy.imposition === "signatures" && (
            <label className="field">
              <span>Booklet size (sheets per signature)</span>
              <div className="row">
                <input
                  type="number"
                  className="text-input narrow"
                  min={1}
                  max={16}
                  value={diy.sheetsPerSignature}
                  onChange={(e) => setDiy({ sheetsPerSignature: Math.max(1, Number(e.target.value) || 1) })}
                />
                <span className="muted">= {diy.sheetsPerSignature * 4} pages per signature</span>
              </div>
            </label>
          )}
          <label className="field">
            <span>Paper</span>
            <select value={diy.paper} onChange={(e) => setDiy({ paper: e.target.value })}>
              {PAPERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {diy.paper === "custom" && (
            <div className="row">
              <label className="field">
                <span>Sheet width ({units})</span>
                <input type="number" className="text-input" value={num(diy.paperWidth)} onChange={(e) => setDiy({ paperWidth: toPt(Number(e.target.value), units) })} />
              </label>
              <label className="field">
                <span>Sheet height ({units})</span>
                <input type="number" className="text-input" value={num(diy.paperHeight)} onChange={(e) => setDiy({ paperHeight: toPt(Number(e.target.value), units) })} />
              </label>
            </div>
          )}
          <div className="checks">
            <label className="check">
              <input type="checkbox" checked={diy.cropMarks} onChange={(e) => setDiy({ cropMarks: e.target.checked })} /> Crop marks
            </label>
            <label className="check">
              <input type="checkbox" checked={diy.bleedMarks} onChange={(e) => setDiy({ bleedMarks: e.target.checked })} /> Bleed marks
            </label>
            <label className="check">
              <input type="checkbox" checked={diy.foldMarks} onChange={(e) => setDiy({ foldMarks: e.target.checked })} /> Fold / spine marks
            </label>
            <label className="check">
              <input type="checkbox" checked={diy.labels} onChange={(e) => setDiy({ labels: e.target.checked })} /> Sheet labels
            </label>
          </div>
          <div className="row">
            <label className="field">
              <span>Bleed ({units})</span>
              <input
                type="number"
                className="text-input"
                min={0}
                step={units === "mm" ? 0.5 : 0.0625}
                disabled={isBlurbProject}
                title={isBlurbProject ? "Blurb books use Blurb's 0.125 in bleed" : undefined}
                value={num(project.format.bleed, 4)}
                onChange={(e) => apply([{ op: "setBleed", bleed: toPt(Number(e.target.value), units) }])}
              />
            </label>
            <label className="field">
              <span>Resolution (dpi)</span>
              <input type="number" className="text-input" min={72} max={1200} step={25} value={diy.dpi} onChange={(e) => setDiy({ dpi: Number(e.target.value) || 300 })} />
            </label>
          </div>
          {diy.imposition === "signatures" && (
            <label className="field">
              <span>Duplex printing flips on the</span>
              <select value={diy.duplex} onChange={(e) => setDiy({ duplex: e.target.value as DiySettings["duplex"] })}>
                <option value="shortEdge">Short edge (usual for booklets)</option>
                <option value="longEdge">Long edge (backs rotated 180°)</option>
              </select>
            </label>
          )}
          {!isBlurbProject && (
            <div className="row">
              <label className="check">
                <input type="checkbox" checked={!!project.cover} onChange={(e) => apply([{ op: "setCover", enabled: e.target.checked }])} /> Separate wrap cover
              </label>
              {project.cover && (
                <label className="field">
                  <span>Spine ({units})</span>
                  <input
                    type="number"
                    className="text-input narrow"
                    min={0}
                    step={units === "mm" ? 0.5 : 0.0625}
                    value={num(diy.spineWidth, 4)}
                    onChange={(e) => setDiy({ spineWidth: toPt(Number(e.target.value), units) })}
                  />
                </label>
              )}
            </div>
          )}
          <div className={`plan ${plan.fits ? "" : "bad"}`}>
            {diy.imposition === "signatures" ? (
              <>
                {plan.pages} pages → {plan.signatures} signature{plan.signatures === 1 ? "" : "s"}, {plan.sheets} sheet{plan.sheets === 1 ? "" : "s"} printed both sides
                {plan.paddedPages > plan.pages && ` (+${plan.paddedPages - plan.pages} blank pages at the end)`}
              </>
            ) : (
              <>{plan.pages} pages, one per sheet</>
            )}
            <br />
            Sheet {fmtLength(plan.sheetWidth, units, 2)} × {fmtLength(plan.sheetHeight, units, 2)}
            {!plan.fits && " — pages do not fit on this paper"}
          </div>
        </div>
      )}

      <div className="export-actions">
        <button className="btn primary block" disabled={running} onClick={run}>
          <Icon name="download" /> {running ? "Exporting…" : target === "blurb" ? "Export for Blurb" : "Export PDF"}
        </button>
      </div>

      {report && (
        <div className="report" ref={reportRef}>
          <strong>{isIPad ? `Saved in Files › On My iPad › Yearbook › ${report.files[0]?.split("/").at(-2)}` : "Saved"}</strong>
          <ul>
            {report.files.map((f) => {
              const url = exportedFileUrl(f);
              const name = f.split("/").pop();
              return (
                <li key={f}>
                  {isIPad ? (
                    name
                  ) : url ? (
                    <a href={url} target="_blank" rel="noreferrer">
                      {name}
                    </a>
                  ) : (
                    <button className="link" onClick={() => revealFile(f)} title={isTauri ? "Show in Finder" : f}>
                      {name}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {isIPad && (
            <button
              className="btn block"
              onClick={(e) => shareFiles(report.files, e.currentTarget).catch((err) => toast(explain(err), "error"))}
            >
              <Icon name="share" /> Share…
            </button>
          )}
          {report.warnings.length > 0 && (
            <>
              <strong>Check</strong>
              <ul className="warnings">
                {report.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

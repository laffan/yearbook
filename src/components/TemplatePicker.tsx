import { useEffect, useRef, useState } from "react";
import { call } from "../lib/api";
import { fromPt, toPt } from "../lib/geometry";
import type { TemplateInfo } from "../lib/types";
import { useStore } from "../store";
import { Modal, Segmented } from "./ui";

export interface TemplateChoice {
  spread?: string | null;
  left?: string | null;
  right?: string | null;
}

function TemplateThumb({ t, aspect, selected, onClick }: { t: TemplateInfo | null; aspect: number; selected: boolean; onClick: () => void }) {
  return (
    <button className={`tpl ${selected ? "on" : ""}`} aria-pressed={selected} onClick={onClick} title={t?.name ?? "Blank"}>
      <div className="tpl-page" style={{ aspectRatio: `${aspect}` }}>
        {t?.scope === "spread" && <div className="tpl-gutter" />}
        {t?.slots.map((s, i) => (
          <div
            key={i}
            className="tpl-slot"
            style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%`, width: `${s.w * 100}%`, height: `${s.h * 100}%` }}
          />
        ))}
      </div>
      <span>{t ? t.name : "Blank"}</span>
    </button>
  );
}

/**
 * Edge margin and gap between photos used by templates. Changes apply to
 * this book and are saved as the default for new books.
 */
function SpacingSettings() {
  const { project, apply, units } = useStore();
  const [margin, setMargin] = useState(project?.layout.margin ?? 36);
  const [gap, setGap] = useState(project?.layout.gap ?? 9);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (!project) return null;
  const save = (m: number, g: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void apply([{ op: "setLayoutPrefs", margin: m, gap: g }]);
      void call("settings.set", { layout: { margin: m, gap: g } });
    }, 300);
  };
  const fmt = (pt: number) => Number(fromPt(pt, units).toFixed(units === "mm" ? 1 : 3));
  const step = units === "mm" ? 1 : 0.0625;
  const maxMargin = Math.min(project.format.width, project.format.height) / 3;
  return (
    <div className="spacing-settings">
      <label>
        <span>Edge margin</span>
        <input
          type="range"
          min={0}
          max={maxMargin}
          step={0.5}
          value={margin}
          onChange={(e) => {
            const v = Number(e.target.value);
            setMargin(v);
            save(v, gap);
          }}
        />
        <input
          type="number"
          className="text-input narrow"
          aria-label={`Edge margin (${units})`}
          min={0}
          step={step}
          value={fmt(margin)}
          onChange={(e) => {
            const v = Math.max(0, toPt(Number(e.target.value), units));
            setMargin(v);
            save(v, gap);
          }}
        />
        <small>{units}</small>
      </label>
      <label>
        <span>Gap between photos</span>
        <input
          type="range"
          min={0}
          max={72}
          step={0.5}
          value={gap}
          onChange={(e) => {
            const v = Number(e.target.value);
            setGap(v);
            save(margin, v);
          }}
        />
        <input
          type="number"
          className="text-input narrow"
          aria-label={`Gap between photos (${units})`}
          min={0}
          step={step}
          value={fmt(gap)}
          onChange={(e) => {
            const v = Math.max(0, toPt(Number(e.target.value), units));
            setGap(v);
            save(margin, v);
          }}
        />
        <small>{units}</small>
      </label>
      <small className="hint">Used for new layouts in this book and saved as your default for new books.</small>
    </div>
  );
}

/**
 * mode "new": pick the layout for a new spread (a spread template, or one
 * template per page). mode "apply": change the layout of the current spread.
 */
export function TemplatePicker({
  mode,
  onClose,
  onPick,
  initialSide,
  isCover,
}: {
  mode: "new" | "apply";
  onClose: () => void;
  onPick: (choice: TemplateChoice & { side?: "left" | "right" | "spread" }) => void;
  initialSide?: "left" | "right" | "spread";
  isCover?: boolean;
}) {
  const { templates, project } = useStore();
  const [kind, setKind] = useState<"pages" | "spread">(initialSide === "spread" ? "spread" : "pages");
  const [left, setLeft] = useState<string | null>(mode === "new" ? "single" : null);
  const [right, setRight] = useState<string | null>(mode === "new" ? "single" : null);
  const [spread, setSpread] = useState<string | null>(null);
  const [side, setSide] = useState<"left" | "right">(initialSide === "left" ? "left" : "right");
  if (!project) return null;
  const pageAspect = project.format.width / project.format.height;
  const pageTpls = templates.filter((t) => t.scope === "page");
  const spreadTpls = templates.filter((t) => t.scope === "spread");
  const labels = isCover ? { left: "Back cover", right: "Front cover" } : { left: "Left page", right: "Right page" };

  const grid = (value: string | null, set: (v: string | null) => void, list: TemplateInfo[], aspect: number, allowBlank: boolean) => (
    <div className="tpl-grid">
      {allowBlank && <TemplateThumb t={null} aspect={aspect} selected={value === null} onClick={() => set(null)} />}
      {list.map((t) => (
        <TemplateThumb key={t.id} t={t} aspect={aspect} selected={value === t.id} onClick={() => set(t.id)} />
      ))}
    </div>
  );

  const canApply = mode === "new" || (kind === "spread" ? !!spread : side === "left" ? !!left : !!right);

  return (
    <Modal
      title={mode === "new" ? "Add Spread" : isCover ? "Cover Layout" : "Change Layout"}
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={!canApply}
            onClick={() => {
              if (mode === "new") {
                onPick(kind === "spread" ? { spread } : { left, right });
              } else if (kind === "spread") {
                onPick({ spread, side: "spread" });
              } else {
                onPick(side === "left" ? { left, side: "left" } : { right, side: "right" });
              }
            }}
          >
            {mode === "new" ? "Add Spread" : "Apply Layout"}
          </button>
        </>
      }
    >
      <SpacingSettings />
      <Segmented
        label="Layout for"
        value={kind}
        onChange={setKind}
        options={[
          { value: "pages", label: isCover ? "Front / back" : "Page by page" },
          { value: "spread", label: isCover ? "Whole cover" : "Across the spread" },
        ]}
      />
      {mode === "apply" && kind === "pages" && (
        <div className="side-picker">
          <Segmented
            label="Page"
            value={side}
            onChange={setSide}
            options={[
              { value: "left", label: labels.left },
              { value: "right", label: labels.right },
            ]}
          />
          <small className="hint">Photos already on that page are kept and flow into the new layout.</small>
        </div>
      )}
      {kind === "spread" ? (
        grid(spread, setSpread, spreadTpls, (pageAspect * 2) || 2, mode === "new")
      ) : mode === "new" ? (
        <div className="tpl-columns">
          <div>
            <h3>{labels.left}</h3>
            {grid(left, setLeft, pageTpls, pageAspect, true)}
          </div>
          <div>
            <h3>{labels.right}</h3>
            {grid(right, setRight, pageTpls, pageAspect, true)}
          </div>
        </div>
      ) : side === "left" ? (
        grid(left, setLeft, pageTpls, pageAspect, false)
      ) : (
        grid(right, setRight, pageTpls, pageAspect, false)
      )}
    </Modal>
  );
}

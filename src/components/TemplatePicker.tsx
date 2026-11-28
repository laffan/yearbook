import { useState } from "react";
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
    <button className={`tpl ${selected ? "on" : ""}`} onClick={onClick} title={t?.name ?? "Blank"}>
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
      title={mode === "new" ? "Add a spread" : isCover ? "Cover layout" : "Change layout"}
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
            {mode === "new" ? "Add spread" : "Apply layout"}
          </button>
        </>
      }
    >
      <Segmented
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

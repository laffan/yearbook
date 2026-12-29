import { FAMILIES } from "../lib/fonts";
import type { Frame, TextAlign, TextContent } from "../lib/types";
import { useStore } from "../store";
import { Icon } from "./ui";

const ALIGNS: { value: TextAlign; label: string; icon: string }[] = [
  { value: "left", label: "Align left", icon: "M4 6h16M4 10h10M4 14h16M4 18h10" },
  { value: "center", label: "Centre", icon: "M4 6h16M7 10h10M4 14h16M7 18h10" },
  { value: "right", label: "Align right", icon: "M4 6h16M10 10h10M4 14h16M10 18h10" },
];

/** Font, size, colour and alignment for the selected text box. */
export function TextToolbar({ frame }: { frame: Frame }) {
  const { apply, setEditingText } = useStore();
  const t = frame.text!;
  const set = (patch: Partial<TextContent>) => apply([{ op: "updateText", frameId: frame.id, ...patch }]);
  return (
    <div className="text-tools" role="toolbar" aria-label="Text">
      <select aria-label="Font" value={t.font} onChange={(e) => set({ font: e.target.value })} style={{ maxWidth: 140 }}>
        {FAMILIES.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      <div className="size-field" title="Font size (pt)">
        <button className="icon-btn tiny" aria-label="Smaller" onClick={() => set({ size: Math.max(4, Math.round((t.size - 1) * 10) / 10) })}>
          −
        </button>
        <input
          aria-label="Font size in points"
          type="number"
          min={4}
          max={600}
          value={Math.round(t.size * 10) / 10}
          onChange={(e) => Number(e.target.value) >= 2 && set({ size: Number(e.target.value) })}
        />
        <button className="icon-btn tiny" aria-label="Larger" onClick={() => set({ size: Math.round((t.size + 1) * 10) / 10 })}>
          +
        </button>
      </div>
      <button className={`icon-btn ${t.bold ? "on" : ""}`} aria-pressed={t.bold} aria-label="Bold" onClick={() => set({ bold: !t.bold })}>
        <strong>B</strong>
      </button>
      <button className={`icon-btn ${t.italic ? "on" : ""}`} aria-pressed={t.italic} aria-label="Italic" onClick={() => set({ italic: !t.italic })}>
        <em style={{ fontFamily: "Georgia, serif" }}>I</em>
      </button>
      <label className="color-chip" title="Text colour">
        <span style={{ background: t.color }} />
        <input type="color" value={t.color} onChange={(e) => set({ color: e.target.value })} aria-label="Text colour" />
      </label>
      {ALIGNS.map((a) => (
        <button
          key={a.value}
          className={`icon-btn ${t.align === a.value ? "on" : ""}`}
          aria-label={a.label}
          aria-pressed={t.align === a.value}
          onClick={() => set({ align: a.value })}
        >
          <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
            <path d={a.icon} />
          </svg>
        </button>
      ))}
      <select aria-label="Line spacing" title="Line spacing" value={String(t.lineHeight)} onChange={(e) => set({ lineHeight: Number(e.target.value) })}>
        {[0.9, 1, 1.1, 1.25, 1.5, 2].map((v) => (
          <option key={v} value={String(v)}>
            {v}×
          </option>
        ))}
        {![0.9, 1, 1.1, 1.25, 1.5, 2].includes(t.lineHeight) && <option value={String(t.lineHeight)}>{t.lineHeight}×</option>}
      </select>
      <button className="icon-btn" onClick={() => setEditingText(frame.id)} title="Edit text (double-click)" aria-label="Edit text">
        <Icon name="pencil" />
      </button>
    </div>
  );
}

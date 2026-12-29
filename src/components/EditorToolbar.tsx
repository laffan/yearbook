import { useState } from "react";
import { setText, stepTextSize } from "../lib/actions";
import { FAMILIES } from "../lib/fonts";
import { spreadLabel } from "../lib/geometry";
import type { Frame, Spread } from "../lib/types";
import { currentSpread, useStore } from "../store";
import { CommandButton, commandTool, MenuChoices, ToolRow, type Tool } from "./ToolRow";
import { Icon, MenuSeparator, PopoverButton, Segmented } from "./ui";

/**
 * The row above the page. Its height never changes; its contents follow what
 * is selected. While cropping, SpreadCanvas puts the crop controls in `slot`,
 * because it holds the crop that is being changed.
 */
export function EditorToolbar({ slot }: { slot: (el: HTMLDivElement | null) => void }) {
  const { selectedFrameId, maskFrameId, spreadId } = useStore();
  const spread = useStore(currentSpread);
  const frame = spread?.frames.find((f) => f.id === selectedFrameId) ?? null;
  if (!spread) return null;
  return (
    <div className="editor-toolbar">
      {maskFrameId ? (
        <div className="toolbar-slot" ref={slot} />
      ) : frame?.text ? (
        <TextTools key={frame.id} frame={frame} />
      ) : frame ? (
        <PhotoTools key={frame.id} frame={frame} />
      ) : (
        <SpreadTools key={spreadId} spread={spread} />
      )}
    </div>
  );
}

/** For any frame: a copy of it, and what is in front of what. */
const ORDER: Tool[] = [
  { id: "before-duplicate", menu: <MenuSeparator /> },
  commandTool("duplicate"),
  { id: "before-order", menu: <MenuSeparator /> },
  commandTool("front", { icon: <Icon name="front" /> }),
  commandTool("back", { icon: <Icon name="back2" /> }),
  commandTool("forward"),
  commandTool("backward"),
];

const deleteButton = <CommandButton id="delete" icon={<Icon name="trash" />} className="danger" />;

function PhotoTools({ frame }: { frame: Frame }) {
  const tools: Tool[] = [
    ...(frame.photoId
      ? [
          commandTool("crop", { icon: <Icon name="crop" size={16} />, label: "Crop" }),
          commandTool("removePhoto", { label: "Remove Photo" }),
        ]
      : []),
    ...ORDER,
  ];
  return <ToolRow label={frame.photoId ? "Photo" : "Empty frame"} tools={tools} trailing={deleteButton} />;
}

const LINE_HEIGHTS = [0.9, 1, 1.1, 1.25, 1.5, 2];

const AlignIcon = ({ d }: { d: string }) => (
  <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** Font, size, colour and alignment for the selected text box. */
function TextTools({ frame }: { frame: Frame }) {
  const t = frame.text!;
  const fonts = FAMILIES.map((f) => ({ value: f.id, label: f.name }));
  const spacings = [...new Set([...LINE_HEIGHTS, t.lineHeight])].sort((a, b) => a - b).map((v) => ({ value: String(v), label: `${v}×` }));

  const tools: Tool[] = [
    {
      id: "font",
      node: (
        <select aria-label="Font" value={t.font} onChange={(e) => setText({ font: e.target.value })} style={{ maxWidth: 150 }}>
          {fonts.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      ),
      menu: <MenuChoices title="Font" value={t.font} options={fonts} onChange={(font) => setText({ font })} />,
    },
    {
      id: "size",
      node: (
        <div className="size-field" role="group" aria-label="Font size">
          <button className="icon-btn tiny" aria-label="Smaller" title="Smaller" onClick={() => stepTextSize(t, -1)}>
            −
          </button>
          <input
            aria-label="Font size in points"
            type="number"
            min={4}
            max={600}
            value={Math.round(t.size * 10) / 10}
            onChange={(e) => Number(e.target.value) >= 2 && setText({ size: Number(e.target.value) })}
          />
          <button className="icon-btn tiny" aria-label="Bigger" title="Bigger" onClick={() => stepTextSize(t, 1)}>
            +
          </button>
        </div>
      ),
      menu: (
        <>
          <MenuSeparator />
          {commandTool("bigger").menu}
          {commandTool("smaller").menu}
        </>
      ),
    },
    commandTool("bold", { icon: <strong>B</strong> }),
    commandTool("italic", { icon: <em style={{ fontFamily: "Georgia, serif" }}>I</em> }),
    {
      id: "color",
      node: (
        <label className="color-chip" title="Text colour">
          <span style={{ background: t.color }} />
          <input type="color" value={t.color} onChange={(e) => setText({ color: e.target.value })} aria-label="Text colour" />
        </label>
      ),
      menu: (
        <label className="menu-item">
          <span className="menu-text">Text Colour</span>
          <span className="color-chip">
            <span style={{ background: t.color }} />
            <input type="color" value={t.color} onChange={(e) => setText({ color: e.target.value })} />
          </span>
        </label>
      ),
    },
    commandTool("alignLeft", { icon: <AlignIcon d="M4 6h16M4 10h10M4 14h16M4 18h10" /> }),
    commandTool("alignCenter", { icon: <AlignIcon d="M4 6h16M7 10h10M4 14h16M7 18h10" /> }),
    commandTool("alignRight", { icon: <AlignIcon d="M4 6h16M10 10h10M4 14h16M10 18h10" /> }),
    commandTool("editText", { icon: <Icon name="pencil" /> }),
    {
      id: "spacing",
      node: (
        <select aria-label="Line spacing" title="Line spacing" value={String(t.lineHeight)} onChange={(e) => setText({ lineHeight: Number(e.target.value) })}>
          {spacings.map((v) => (
            <option key={v.value} value={v.value}>
              {v.label}
            </option>
          ))}
        </select>
      ),
      menu: (
        <MenuChoices title="Line Spacing" value={String(t.lineHeight)} options={spacings} onChange={(v) => setText({ lineHeight: Number(v) })} />
      ),
    },
    ...ORDER,
  ];
  return <ToolRow label="Text" tools={tools} trailing={deleteButton} />;
}

const SWATCHES: [string, string][] = [
  ["#ffffff", "White"],
  ["#f5f1ea", "Cream"],
  ["#e8e4dc", "Sand"],
  ["#d9e2ec", "Pale blue"],
  ["#1f2937", "Slate"],
  ["#111111", "Black"],
  ["#7c2d12", "Rust"],
  ["#14532d", "Forest green"],
];

/** Nothing selected: what can be done to the spread as a whole. */
function SpreadTools({ spread }: { spread: Spread }) {
  const { project, showGuides } = useStore();
  if (!project) return null;
  const n = project.spreads.length;
  const index = project.spreads.findIndex((s) => s.id === spread.id);
  const isCover = project.cover?.id === spread.id;
  const single = index === 0 || index === n - 1;
  const name = isCover ? "Cover" : `${single ? "Page" : "Pages"} ${spreadLabel(n, index)}`;
  const background = <BackgroundPicker spread={spread} bothPages={!isCover && !single} />;

  const tools: Tool[] = [
    commandTool("layout", { icon: <Icon name="layout" size={16} />, label: "Layout" }),
    {
      id: "background",
      node: (
        <PopoverButton
          popoverClass="bg-popover"
          title="Background colour"
          label={
            <>
              <Icon name="palette" size={16} /> Background
            </>
          }
        >
          {background}
        </PopoverButton>
      ),
      menu: (
        <div role="group" aria-label="Background">
          <MenuSeparator />
          <div className="menu-title">Background</div>
          <div className="menu-custom">{background}</div>
        </div>
      ),
    },
    commandTool("addText", { icon: <span className="text-icon" aria-hidden="true">T</span>, label: "Text" }),
    commandTool("autofill", { icon: <Icon name="wand" size={16} />, label: "Autofill" }),
    commandTool("guides", { icon: <Icon name="guides" size={16} />, label: "Guides", pressed: showGuides }),
  ];
  return (
    <>
      <strong className="pages-label">{name}</strong>
      <ToolRow label={name} tools={tools} />
    </>
  );
}

function BackgroundPicker({ spread, bothPages }: { spread: Spread; bothPages: boolean }) {
  const { apply } = useStore();
  const [side, setSide] = useState<"spread" | "left" | "right">("spread");
  const target = bothPages ? side : "spread";
  const current =
    (target === "left" ? spread.backgroundLeft : target === "right" ? spread.backgroundRight : null) ?? spread.background ?? "#ffffff";
  const set = (color: string | null) =>
    apply([{ op: "setBackground", spreadId: spread.id, color, ...(target === "spread" ? {} : { side: target }) }]);
  return (
    <>
      {bothPages && (
        <Segmented
          label="Apply background to"
          value={side}
          onChange={setSide}
          options={[
            { value: "spread", label: "Spread" },
            { value: "left", label: "Left page" },
            { value: "right", label: "Right page" },
          ]}
        />
      )}
      <div className="swatches">
        {SWATCHES.map(([c, label]) => (
          <button
            key={c}
            className={`swatch ${current === c ? "on" : ""}`}
            style={{ background: c }}
            title={label}
            aria-label={label}
            aria-pressed={current === c}
            onClick={() => set(c === "#ffffff" && target === "spread" ? null : c)}
          />
        ))}
        <label className="swatch custom" title="Custom colour">
          <input type="color" aria-label="Custom colour" value={current} onChange={(e) => set(e.target.value)} />
        </label>
      </div>
    </>
  );
}

import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { commandAvailable, commandChecked, commandHasState, commandTitle, runCommand, shortcutLabel, type CommandId } from "../lib/commands";
import { useStore } from "../store";
import { Icon, MenuItem, MenuSeparator, PopoverButton } from "./ui";

export interface Tool {
  id: string;
  /** In the row. Without it the tool is only in the More menu. */
  node?: ReactNode;
  /** In the More menu, when the row has no room for it. */
  menu: ReactNode;
}

const GAP = 4;
const MORE = 44 + GAP;

/**
 * A single row of controls that never wraps: the ones that don't fit are in
 * a More menu instead. `trailing` controls always stay.
 */
export function ToolRow({ label, tools, trailing }: { label: string; tools: Tool[]; trailing?: ReactNode }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const trailingRef = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(tools.length);
  const inRow = tools.filter((t) => t.node);
  const menuOnly = tools.length > inRow.length;
  const ids = inRow.map((t) => t.id).join();

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const measure = () => {
      const widths = Array.from(row.querySelectorAll<HTMLElement>(":scope > .tools > .tool"), (el) => el.offsetWidth + GAP);
      const style = getComputedStyle(row);
      const room = row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) + GAP - (trailingRef.current?.offsetWidth ?? 0);
      const all = widths.reduce((a, b) => a + b, 0);
      let left = menuOnly || all > room ? room - MORE : room;
      let n = 0;
      while (n < widths.length && widths[n] <= left) left -= widths[n++];
      setFits(n);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    if (trailingRef.current) ro.observe(trailingRef.current);
    row.querySelectorAll(":scope > .tools > .tool").forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [ids, menuOnly]);

  const shown = new Set(inRow.slice(0, fits));
  const hidden = tools.filter((t) => !shown.has(t));
  return (
    <div className="tool-row" ref={rowRef} role="toolbar" aria-label={label}>
      <div className="tools">
        {inRow.map((t, i) => (
          // Out of sight but still there, to know when it fits again.
          <div key={t.id} className="tool" style={i < fits ? undefined : { visibility: "hidden" }}>
            {t.node}
          </div>
        ))}
      </div>
      {hidden.length > 0 && (
        <PopoverButton menu className="icon-btn more-btn" ariaLabel="More" title="More" label={<Icon name="more" />}>
          {hidden.map((t) => (
            <Fragment key={t.id}>{t.menu}</Fragment>
          ))}
        </PopoverButton>
      )}
      {trailing && (
        <div className="trailing" ref={trailingRef}>
          {trailing}
        </div>
      )}
    </div>
  );
}

/** A command as a line in a menu. */
export function CommandItem({ id, danger, children }: { id: CommandId; danger?: boolean; children?: ReactNode }) {
  useStore();
  return (
    <MenuItem
      onClick={() => runCommand(id)}
      disabled={!commandAvailable(id)}
      checked={commandHasState(id) ? commandChecked(id) : undefined}
      danger={danger}
      shortcut={shortcutLabel(id)}
    >
      {children ?? commandTitle(id)}
    </MenuItem>
  );
}

/** A command as an icon or labelled button. */
export function CommandButton({
  id,
  icon,
  label,
  className,
  pressed,
}: {
  id: CommandId;
  icon?: ReactNode;
  /** Shown beside the icon; without it the button is an icon only. */
  label?: string;
  className?: string;
  pressed?: boolean;
}) {
  useStore();
  const title = commandTitle(id).replace("…", "");
  const key = shortcutLabel(id);
  const on = pressed ?? commandChecked(id);
  return (
    <button
      className={`${label ? "btn small" : "icon-btn"} ${on ? "on" : ""} ${className ?? ""}`}
      title={key ? `${title} (${key})` : title}
      aria-label={label ? undefined : title}
      aria-pressed={pressed ?? (commandHasState(id) ? on : undefined)}
      disabled={!commandAvailable(id)}
      onClick={() => runCommand(id)}
    >
      {icon}
      {label && <span>{label}</span>}
    </button>
  );
}

/** A tool that is a command, in the row and in the More menu alike. */
export const commandTool = (id: CommandId, button?: Omit<Parameters<typeof CommandButton>[0], "id">, danger?: boolean): Tool => ({
  id,
  node: button && <CommandButton id={id} {...button} />,
  menu: <CommandItem id={id} danger={danger} />,
});

/** A titled group of choices in a menu, for what is a pop-up in the row. */
export function MenuChoices<T extends string>({
  title,
  value,
  options,
  onChange,
}: {
  title: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={title}>
      <MenuSeparator />
      <div className="menu-title">{title}</div>
      {options.map((o) => (
        <MenuItem key={o.value} radio checked={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </MenuItem>
      ))}
    </div>
  );
}

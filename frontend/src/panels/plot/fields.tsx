import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Cell } from "../../viz/table";
import { colorOf, DARK } from "../../viz/theme";

/** Those of one `group` that follow each other stand under its name. */
export type Option = string | { value: string; label: string; group?: string };

/** A choice; `""` stands for none. */
export function Choice({ label, value, options, none, onChange }: {
  label: string;
  value: string | undefined;
  options: Option[];
  /** The text of the choice of none, when there is one. */
  none?: string;
  onChange: (value: string | undefined) => void;
}) {
  const all: Array<Exclude<Option, string>> = options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
  const known = value === undefined || value === "" || all.some((o) => o.value === value);
  const runs: Array<{ group?: string; of: typeof all }> = [];
  for (const option of all) {
    if (runs.length === 0 || runs.at(-1)!.group !== option.group) runs.push({ group: option.group, of: [] });
    runs.at(-1)!.of.push(option);
  }
  const listed = (of: typeof all) => of.map((o) => <option key={o.value} value={o.value}>{o.label}</option>);
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)}>
        {none !== undefined && <option value="">{none}</option>}
        {!known && <option value={value}>{value} (not there)</option>}
        {runs.map(({ group, of }) => (group === undefined ? listed(of) : <optgroup key={group} label={group}>{listed(of)}</optgroup>))}
      </select>
    </label>
  );
}

/**
 * An input that gives its value when it is committed (Enter, leaving it, letting go of a slider).
 * It then shows the value it has: what was refused is gone, unless it `keeps` it to be corrected.
 */
export function Entry({ label, type, value, placeholder, min, max, step, keeps = false, onMove, onCommit }: {
  label: string;
  type: "text" | "number" | "range" | "color";
  value: string | number | undefined;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number | "any";
  keeps?: boolean;
  /** Given each value on the way to the one that is committed. */
  onMove?: (value: string) => void;
  onCommit: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  const shown = value === undefined ? "" : String(value);
  const now = useRef(shown);
  now.current = shown;
  // React's onChange follows every key and every move of a slider: listen to the DOM's own event.
  useEffect(() => {
    const element = input.current!;
    const heard = () => {
      commit.current(element.value);
      if (!keeps) setTimeout(() => (element.value = now.current));
    };
    element.addEventListener("change", heard);
    return () => element.removeEventListener("change", heard);
  }, [keeps]);
  useEffect(() => {
    if (input.current) input.current.value = shown;
  }, [shown]);
  return <input ref={input} aria-label={label} title={label} data-shown={shown} {...{ type, placeholder, min, max, step }} defaultValue={shown} onInput={onMove && ((e) => onMove(e.currentTarget.value))} />;
}

export function Field({ label, ...entry }: Parameters<typeof Entry>[0]) {
  return (
    <label className="field">
      <span>{label}</span>
      <Entry label={label} {...entry} />
    </label>
  );
}

/** A number, or none when the field is empty; what is not a number is not given. */
export function NumberField({ onCommit, ...rest }: Omit<Parameters<typeof Entry>[0], "type" | "onCommit"> & { onCommit: (value: number | undefined) => void }) {
  return (
    <Field
      {...rest}
      type="number"
      step={rest.step ?? "any"}
      onCommit={(text) => {
        const value = text.trim() === "" ? undefined : Number(text);
        if (value === undefined || Number.isFinite(value)) onCommit(value);
      }}
    />
  );
}

/** A slider that says its value, also while it moves. */
export function Slider({ label, value, unit = "", ...rest }: Omit<Parameters<typeof Entry>[0], "type" | "onCommit" | "value"> & { value: number; unit?: string; onCommit: (value: number) => void }) {
  const { onCommit, ...range } = rest;
  const [moved, setMoved] = useState<string>();
  return (
    <label className="field">
      <span>{label} <span className="muted">{moved ?? value}{unit}</span></span>
      <Entry
        label={label} type="range" value={value} {...range} onMove={setMoved}
        onCommit={(text) => {
          setMoved(undefined);
          onCommit(Number(text));
        }}
      />
    </label>
  );
}

export function Check({ label, name, checked, lacks, onChange }: {
  label: string;
  name?: string;
  checked: boolean;
  /** Why it cannot be turned on. */
  lacks?: string;
  onChange: (checked: boolean) => void;
}) {
  const why = useId();
  const off = lacks !== undefined && !checked;
  return (
    <label className="check">
      <input
        type="checkbox" aria-label={name ?? label} aria-disabled={off || undefined} aria-describedby={lacks ? why : undefined}
        checked={checked} onChange={(e) => !off && onChange(e.target.checked)}
      /> {label}
      {lacks && <span id={why} className="muted small">{lacks}</span>}
    </label>
  );
}

/** A button that keeps the focus, and so the keyboard, when there is nothing for it to do. */
export function Action({ label, title, why, does, children }: {
  label?: string;
  title?: string;
  /** The id of the text that says why there is nothing to do. */
  why?: string;
  does: (() => void) | undefined;
  children: ReactNode;
}) {
  return <button type="button" aria-label={label} title={title} aria-describedby={why} aria-disabled={does === undefined} onClick={() => does?.()}>{children}</button>;
}

const MAX_VALUES = 60;

/** Values to show or not; those beyond the first can be looked for. */
export function ValueList({ label, values, toggle, all, none }: {
  label: string;
  values: Array<{ value: Cell; name: string; on: boolean; lacks?: string }>;
  toggle: (value: Cell, on: boolean) => void;
  all?: () => void;
  none?: () => void;
}) {
  const [find, setFind] = useState("");
  const found = values.filter(({ name }) => name.toLowerCase().includes(find.toLowerCase()));
  const shown = found.slice(0, MAX_VALUES);
  return (
    <>
      <div className="form-row">
        <span className="spacer plot-values-name">{label}</span>
        {values.length > 1 && all && <button type="button" onClick={all}>all</button>}
        {values.length > 1 && none && <button type="button" onClick={none}>none</button>}
      </div>
      {values.length > MAX_VALUES && (
        <input type="search" placeholder="find a value…" aria-label={`Find among the ${values.length} values of ${label}`} value={find} onChange={(e) => setFind(e.target.value)} />
      )}
      <div className="plot-values">
        {shown.map(({ value, name, on, lacks }) => <Check key={`${typeof value} ${value}`} label={name} checked={on} lacks={lacks} onChange={(next) => toggle(value, next)} />)}
        {found.length > shown.length && <div className="muted small">… {found.length - shown.length} more</div>}
      </div>
    </>
  );
}

const PALETTE = [
  ...["blue", "orange", "green", "amber", "pink", "leaf green", "purple", "red"].map((name, i) => ({ name, color: `series-${i + 1}` })),
  { name: "text color", color: "ink" }, { name: "gray", color: "muted" },
];

/** The palette's colors, which are told apart well, and any other. */
export function Color({ label, value, custom = true, onChange }: { label: string; value: string; custom?: boolean; onChange: (color: string) => void }) {
  return (
    <div className="field" role="group" aria-label={`${label} choices`}>
      <span>{label}</span>
      <div className="swatches">
        {PALETTE.map(({ name, color }) => {
          const on = colorOf(color, DARK) === colorOf(value, DARK);
          return (
            <button
              key={name} type="button" title={name} aria-label={`${label}: ${name}`} aria-pressed={on} className={on ? "swatch-button on" : "swatch-button"}
              style={{ background: colorOf(color, DARK) }} onClick={() => onChange(color)}
            />
          );
        })}
        {custom && <Entry label={label} type="color" value={colorOf(value, DARK)} onCommit={onChange} />}
      </div>
    </div>
  );
}

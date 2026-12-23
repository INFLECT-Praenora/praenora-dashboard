import { useEffect, useRef } from "react";

export type Option = string | { value: string; label: string };

/** A choice; `""` stands for none. */
export function Choice({ label, value, options, none, onChange }: {
  label: string;
  value: string | undefined;
  options: Option[];
  /** The text of the choice of none, when there is one. */
  none?: string;
  onChange: (value: string | undefined) => void;
}) {
  const all = options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
  const known = value === undefined || value === "" || all.some((o) => o.value === value);
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)}>
        {none !== undefined && <option value="">{none}</option>}
        {!known && <option value={value}>{value} (not there)</option>}
        {all.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

/**
 * An input that gives its value when it is committed (Enter, leaving it, letting go of a slider).
 * It then shows the value it has: what was refused is gone, unless it `keeps` it to be corrected.
 */
export function Entry({ label, type, value, placeholder, min, max, step, keeps = false, onCommit }: {
  label: string;
  type: "text" | "number" | "range" | "color";
  value: string | number | undefined;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number | "any";
  keeps?: boolean;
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
  return <input ref={input} aria-label={label} title={label} {...{ type, placeholder, min, max, step }} defaultValue={shown} />;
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

export function Check({ label, name, checked, onChange }: { label: string; name?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" aria-label={name ?? label} checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

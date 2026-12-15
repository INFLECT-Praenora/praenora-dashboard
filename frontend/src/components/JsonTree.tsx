import { useState } from "react";

const MAX_ITEMS = 200;

function Leaf({ value }: { value: unknown }) {
  const kind = value === null ? "null" : typeof value;
  const text = typeof value === "string" ? JSON.stringify(value) : String(value);
  return <span className={`json-${kind}`}>{text}</span>;
}

/** A collapsible JSON tree; containers below `openDepth` start collapsed. */
export function JsonTree({ value, name, depth = 0, openDepth = 2 }: {
  value: unknown;
  name?: string;
  depth?: number;
  openDepth?: number;
}) {
  const [open, setOpen] = useState(depth < openDepth);
  const label = name !== undefined ? <span className="json-key">{name}: </span> : null;
  if (value === null || typeof value !== "object") {
    return (
      <div className="json-row" style={{ paddingLeft: depth * 12 }}>
        {label}
        <Leaf value={value} />
      </div>
    );
  }
  const entries = Array.isArray(value)
    ? value.map((v, i) => [String(i), v] as const)
    : Object.entries(value as Record<string, unknown>);
  const brackets = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  return (
    <div>
      <div className="json-row json-toggle" style={{ paddingLeft: depth * 12 }} onClick={() => setOpen(!open)}>
        <span className="json-caret">{open ? "▾" : "▸"}</span>
        {label}
        {brackets[0]}
        {!open && <span className="json-more"> {entries.length} items {brackets[1]}</span>}
      </div>
      {open &&
        entries.slice(0, MAX_ITEMS).map(([k, v]) => (
          <JsonTree key={k} name={k} value={v} depth={depth + 1} openDepth={openDepth} />
        ))}
      {open && entries.length > MAX_ITEMS && (
        <div className="json-row json-more" style={{ paddingLeft: (depth + 1) * 12 }}>
          … {entries.length - MAX_ITEMS} more
        </div>
      )}
    </div>
  );
}

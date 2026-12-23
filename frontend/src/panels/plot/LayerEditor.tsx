import { useMemo, useState } from "react";
import type { Look } from "../../viz/compile";
import { DASHES, DERIVATIONS, MARKS, RAMPS, SHAPES, STATS, type Filter, type Layer, type LayerStyle } from "../../viz/doc";
import { COMPARES, observationsIn, type LayerTable } from "../../viz/layers";
import { categoryOf, DEFAULT_BINS, resolve } from "../../viz/rows";
import { parseTicks, type Scope } from "../../viz/scope";
import type { Cell, Column, Table } from "../../viz/table";
import { colorOf, DARK } from "../../viz/theme";
import { layerFor, type StreamSample } from "../../viz/views";
import { Check, Choice, Entry, Field, NumberField, type Option } from "./fields";

const SCOPES: Option[] = [
  { value: "cursor", label: "at the cursor" },
  { value: "upto", label: "up to the cursor" },
  { value: "last", label: "the last few" },
  { value: "ticks", label: "chosen" },
  { value: "all", label: "all" },
];
const COMPUTED: Record<(typeof DERIVATIONS)[number], string> = {
  intervals: "intervals of the ensemble",
  center: "median and mean of the ensemble",
  residuals: "each prediction against observations",
  ensemble: "the ensemble against observations",
  pit: "ranks of observations (PIT)",
  coverage: "coverage of intervals",
  pairs: "pairs of parameters",
};
const PALETTE = [
  ...["blue", "orange", "green", "amber", "pink", "leaf green", "purple", "red"].map((name, i) => ({ name, color: `series-${i + 1}` })),
  { name: "text color", color: "ink" }, { name: "gray", color: "muted" },
];
const MAX_VALUES = 60;

type Change = (patch: Partial<Layer>) => void;

function Ticks({ scope, onChange }: { scope: Scope; onChange: (scope: Scope) => void }) {
  const [error, setError] = useState<string | null>(null);
  const start: Record<Scope["kind"], Scope> = {
    cursor: { kind: "cursor" }, upto: { kind: "upto" }, last: { kind: "last", n: 5 }, ticks: { kind: "ticks", expr: "0" }, all: { kind: "all" },
  };
  return (
    <>
      <Choice label="Ticks" value={scope.kind} options={SCOPES} onChange={(kind) => { setError(null); onChange(start[kind as Scope["kind"]]); }} />
      {scope.kind === "last" && <NumberField label="How many messages" min={1} step={1} value={scope.n} onCommit={(n) => n !== undefined && n >= 1 && onChange({ kind: "last", n: Math.round(n) })} />}
      {scope.kind === "ticks" && (
        <Field
          label="Which ticks" type="text" keeps value={scope.expr} placeholder="0, 5, 10-20, 0-100:10"
          onCommit={(expr) => {
            try {
              parseTicks(expr);
              setError(null);
              onChange({ kind: "ticks", expr });
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        />
      )}
      {error && <div className="errors small wide">{error}</div>}
    </>
  );
}

function Color({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  return (
    <div className="field" role="group" aria-label={`${label} choices`}>
      <span>{label}</span>
      <div className="swatches">
        {PALETTE.map(({ name, color }) => {
          const on = colorOf(color, DARK) === colorOf(value, DARK);
          return (
            <button
              key={name} title={name} aria-label={`${label}: ${name}`} aria-pressed={on} className={on ? "swatch-button on" : "swatch-button"}
              style={{ background: colorOf(color, DARK) }} onClick={() => onChange(color)}
            />
          );
        })}
        <Entry label={label} type="color" value={colorOf(value, DARK)} onCommit={onChange} />
      </div>
    </div>
  );
}

function FilterEditor({ filter, column, table, onChange, onRemove }: {
  filter: Filter;
  column: Column | undefined;
  table: Table;
  onChange: (filter: Filter) => void;
  onRemove: () => void;
}) {
  const [find, setFind] = useState("");
  const { column: name, in: only, notIn = [] } = filter;
  const listed = column?.type === "category" || only !== undefined || filter.notIn !== undefined;
  const values = useMemo(() => {
    if (!column || !listed) return [];
    // Those chosen at another tick may not be in the table now: they stay as they are.
    const all = new Set<Cell>([...table.rows.map((row) => row[column.name] ?? null), ...(filter.in ?? []), ...(filter.notIn ?? [])]);
    const order = new Intl.Collator(undefined, { numeric: true });
    return [...all].sort((a, b) => order.compare(categoryOf(a), categoryOf(b)));
  }, [column, table, listed, filter.in, filter.notIn]);
  const found = values.filter((v) => categoryOf(v).toLowerCase().includes(find.toLowerCase()));
  const shown = found.slice(0, MAX_VALUES);
  const toggle = (value: Cell, on: boolean) => {
    const change = (list: Cell[], add: boolean) => (add ? [...list, value] : list.filter((v) => v !== value));
    onChange(only ? { column: name, in: change(only, on) } : { column: name, notIn: change(notIn, !on) });
  };
  return (
    <div className="plot-filter">
      <div className="form-row"><b className="spacer">{name}</b><button aria-label={`Remove the filter on ${name}`} onClick={onRemove}>✕</button></div>
      {!column && <div className="muted small">There is no such column.</div>}
      {listed ? (
        <>
          {values.length > 1 && (
            <div className="form-row">
              <button onClick={() => onChange({ column: name })}>all</button>
              <button onClick={() => onChange({ column: name, in: [] })}>none</button>
            </div>
          )}
          {values.length > MAX_VALUES && (
            <input type="search" placeholder="find a value…" aria-label={`Find among the ${values.length} values of ${name}`} value={find} onChange={(e) => setFind(e.target.value)} />
          )}
          <div className="plot-values">
            {shown.map((v) => <Check key={`${typeof v} ${v}`} label={categoryOf(v)} checked={only ? only.includes(v) : !notIn.includes(v)} onChange={(on) => toggle(v, on)} />)}
            {found.length > shown.length && <div className="muted small">… {found.length - shown.length} more</div>}
          </div>
        </>
      ) : (
        <div className="fields">
          <NumberField label={`${name} minimum`} value={filter.min} onCommit={(min) => onChange({ ...filter, min })} />
          <NumberField label={`${name} maximum`} value={filter.max} onCommit={(max) => onChange({ ...filter, max })} />
        </div>
      )}
    </div>
  );
}

function StyleEditor({ layer, colored, look, colors, onChange, onColor }: {
  layer: Layer;
  /** The column that colors it. */
  colored: Column | undefined;
  /** How it is drawn now: what was not chosen shows as it is. */
  look: Look | undefined;
  /** The categories' colors. */
  colors: Map<string, string> | undefined;
  onChange: (style: LayerStyle) => void;
  /** A color for a category, in all layers. */
  onColor: (name: string, color: string) => void;
}) {
  const { style, mark } = layer;
  const set = (patch: Partial<LayerStyle>) => onChange({ ...style, ...patch });
  const stroked = mark === "line" || mark === "rule";
  return (
    <div className="fields">
      {(!colored || look?.color !== undefined) && <Color label="Color" value={style.color ?? look?.color ?? "series-1"} onChange={(color) => set({ color })} />}
      {look?.categories?.map((name) => (
        <div key={name} className="field-inline">
          <Entry label={`Color of ${name}`} type="color" value={colors?.get(name)} onCommit={(color) => onColor(name, color)} /> {name}
        </div>
      ))}
      {colored?.type === "number" && <Choice label="Color ramp" value={style.ramp ?? "blue"} options={[...RAMPS]} onChange={(ramp) => set({ ramp: ramp as LayerStyle["ramp"] })} />}
      <Field label="Opacity" type="range" min={0.05} max={1} step={0.05} value={style.opacity ?? look?.opacity ?? 1} onCommit={(v) => set({ opacity: Number(v) })} />
      {(stroked || mark === "point") && <NumberField label="Line width" min={0} max={20} step={0.5} value={style.width} placeholder="auto" onCommit={(width) => set({ width })} />}
      {stroked && <Choice label="Line" value={style.dash ?? "solid"} options={[...DASHES]} onChange={(dash) => set({ dash: dash as LayerStyle["dash"] })} />}
      {mark === "point" && (
        <>
          <NumberField label="Marker size" min={1} max={2000} value={style.size} placeholder="auto" onCommit={(size) => set({ size })} />
          {!layer.shape && <Choice label="Marker" value={style.shape ?? "circle"} options={[...SHAPES]} onChange={(shape) => set({ shape: shape as LayerStyle["shape"] })} />}
          <Check label="filled" name="Filled markers" checked={style.filled ?? true} onChange={(filled) => set({ filled })} />
        </>
      )}
    </div>
  );
}

/** What a layer draws and how. */
export function LayerEditor({ layer, made, samples, look, colors, kinds, onChange, onColor }: {
  layer: Layer;
  made: LayerTable;
  samples: StreamSample[];
  look: Look | undefined;
  colors: Map<string, string> | undefined;
  /** The kinds of prediction that a computed table can be made of. */
  kinds: string[];
  onChange: Change;
  onColor: (name: string, color: string) => void;
}) {
  const { table } = made;
  const sample = samples.find((s) => s.stream.source === layer.source);
  const observed = samples.filter((s) => observationsIn(s.tables) !== undefined && s.stream.source !== layer.source);
  const own = sample?.tables.find((t) => t.name === layer.table);
  const columns: Option[] = table.columns.map((c) => ({ value: c.name, label: c.label && c.label !== c.name ? `${c.name} – ${c.label}` : c.name }));
  const named = (ref: string | undefined) => (ref === undefined ? undefined : (resolve(table, ref)?.name ?? (ref.startsWith("@") ? undefined : ref)));
  const compares = layer.derive !== undefined && COMPARES.includes(layer.derive);
  const options = layer.options ?? {};
  const setOption = (patch: NonNullable<Layer["options"]>) => onChange({ options: { ...options, ...patch } });

  /** Another table: its axes are guessed, since the columns are others; the rest stays. */
  const draw = (from: StreamSample | undefined, name: string | undefined, derive?: Layer["derive"]) => {
    const target = from?.tables.find((t) => t.name === name) ?? from?.tables[0];
    if (!from || !target) return;
    const observations = observed.find((s) => s.tables.some((t) => t.holds === "observations")) ?? observed[0];
    const known = observed.find((s) => s.stream.source === layer.against) ?? observations;
    const next = layerFor(from, target, derive, known?.stream);
    onChange({
      against: undefined, againstType: undefined, options: undefined, derive: undefined, x: undefined, x2: undefined, y: undefined, y2: undefined, color: undefined, shape: undefined,
      stat: undefined, bins: undefined, name: undefined, ...next, id: layer.id, ticks: next.ticks, style: layer.style,
    });
  };

  const { mark, stat } = layer;
  const x2 = !stat && (mark === "bar" || mark === "rule");
  const y2 = mark === "band" || (!stat && mark === "rule");
  const upright = mark === "histogram" || (stat !== undefined && mark !== "heatmap" && resolve(table, layer.y)?.type !== "category");
  const binned = upright && resolve(table, layer.x)?.type === "number";
  const axis = (label: string, key: "x" | "y" | "x2" | "y2") => (
    <Choice label={label} value={named(layer[key])} none="–" options={columns} onChange={(v) => onChange({ [key]: v })} />
  );
  return (
    <div className="plot-layer-body">
      <div className="fields">
        <Field label="Name" type="text" value={layer.name} placeholder={layer.table} onCommit={(name) => onChange({ name: name || undefined })} />
        <Choice label="Messages of" value={layer.source} options={samples.map((s) => s.stream.source)} onChange={(source) => draw(samples.find((s) => s.stream.source === source), undefined)} />
        <Choice label="Table" value={layer.table} options={(sample?.tables ?? []).map((t) => t.name)} onChange={(name) => draw(sample, name)} />
        <Choice
          label="Computed" value={layer.derive} none="no: its rows as they are"
          options={DERIVATIONS.map((d) => ({ value: d, label: COMPUTED[d] }))}
          onChange={(derive) => draw(sample, layer.table, derive as Layer["derive"])}
        />
        {compares && <Choice label="Observations of" value={layer.against} none="–" options={observed.map((s) => s.stream.source)} onChange={(against) => onChange({ against, againstType: observed.find((s) => s.stream.source === against)?.stream.type ?? undefined })} />}
        {layer.derive && layer.derive !== "pairs" && kinds.length > 1 && (
          <Choice label="Kind of prediction" value={options.kind} none="automatic" options={kinds} onChange={(kind) => setOption({ kind })} />
        )}
        {layer.derive && !["pairs", "residuals"].includes(layer.derive) && own?.columns.some((c) => c.role === "candidate") && (
          <Check label="one ensemble per candidate" checked={options.pool === false} onChange={(each) => setOption({ pool: !each })} />
        )}
        {compares && (
          <>
            <Choice
              label="Compared" value={options.phase} none="automatic"
              options={[{ value: "forecast", label: "forecasts only" }, { value: "fit", label: "fits only" }, { value: "either", label: "forecasts, or else fits" }, { value: "all", label: "both" }]}
              onChange={(phase) => setOption({ phase: phase as NonNullable<Layer["options"]>["phase"] })}
            />
            <Check label="only observations up to the cursor" checked={options.knownOnly ?? false} onChange={(knownOnly) => setOption({ knownOnly })} />
          </>
        )}
        {layer.derive === "ensemble" && <Check label="only the latest forecast of each" checked={options.latest ?? false} onChange={(latest) => setOption({ latest })} />}
        {layer.derive === "pairs" && <NumberField label="Parameters paired" min={2} max={8} step={1} value={options.parameters ?? 4} onCommit={(parameters) => setOption({ parameters })} />}
        <Ticks scope={layer.ticks} onChange={(ticks) => onChange({ ticks })} />
      </div>
      <h4>Drawing</h4>
      <div className="fields">
        <Choice label="Mark" value={layer.mark} options={[...MARKS]} onChange={(mark) => onChange({ mark: mark as Layer["mark"] })} />
        {axis("X", "x")}
        {x2 && axis("X end", "x2")}
        {layer.mark !== "histogram" && axis("Y", "y")}
        {y2 && axis("Y end", "y2")}
        <Choice label="Color by" value={named(layer.color)} none="one color" options={columns} onChange={(color) => onChange({ color })} />
        {layer.mark === "point" && <Choice label="Shape by" value={named(layer.shape)} none="one shape" options={columns} onChange={(shape) => onChange({ shape })} />}
        {mark !== "histogram" && mark !== "band" && (
          <Choice label={mark === "heatmap" ? "Statistic of the color" : "Statistic"} value={layer.stat} none="none: every row" options={[...STATS]} onChange={(stat) => onChange({ stat: stat as Layer["stat"] })} />
        )}
        {binned && (
          <NumberField label="Bins of X" min={1} max={500} step={1} value={layer.bins} placeholder={mark === "histogram" ? String(DEFAULT_BINS) : "none"} onCommit={(bins) => onChange({ bins })} />
        )}
      </div>
      {(layer.mark === "line" || layer.mark === "band") && (
        <details>
          <summary>One {layer.mark} for each: {layer.lines.map(named).filter(Boolean).join(", ") || "color only"}</summary>
          <div className="plot-values">
            {table.columns.map((c) => {
              const on = layer.lines.some((ref) => named(ref) === c.name);
              const others = layer.lines.flatMap((ref) => named(ref) ?? []).filter((n) => n !== c.name);
              return <Check key={c.name} label={c.name} name={`One line for each ${c.name}`} checked={on} onChange={(add) => onChange({ lines: add ? [...others, c.name] : others })} />;
            })}
          </div>
        </details>
      )}
      <h4>Rows</h4>
      {layer.filters.map((filter, i) => (
        <FilterEditor
          key={`${filter.column} ${i}`} filter={filter} column={resolve(table, filter.column)} table={table}
          onChange={(f) => onChange({ filters: layer.filters.map((other, n) => (n === i ? f : other)) })}
          onRemove={() => onChange({ filters: layer.filters.filter((_, n) => n !== i) })}
        />
      ))}
      <Choice label="Add a filter" value={undefined} none="all rows" options={columns} onChange={(column) => column && onChange({ filters: [...layer.filters, { column }] })} />
      <h4>Look</h4>
      <StyleEditor layer={layer} colored={resolve(table, layer.color)} look={look} colors={colors} onChange={(style) => onChange({ style })} onColor={onColor} />
    </div>
  );
}

import { useMemo, useState } from "react";
import { byName } from "../../viz/colors";
import { kindsOf, PAIRED, usualKind, usualPhase } from "../../viz/compare";
import type { Look } from "../../viz/compile";
import { DASHES, DERIVATIONS, MARKS, RAMPS, SHAPES, STATS, type Filter, type Layer, type LayerStyle } from "../../viz/doc";
import { COMPARES, observationsIn, type LayerTable } from "../../viz/layers";
import { categoryOf, DEFAULT_BINS, refOf, resolve } from "../../viz/rows";
import { parseTicks, type Scope } from "../../viz/scope";
import { areaOf, diameterOf, optioned, takesBins } from "../../viz/settings";
import type { Cell, Column, Table } from "../../viz/table";
import { layerFor, type StreamSample } from "../../viz/views";
import { columnNames, columnWords, DERIVED_WORDS, MARK_WORDS, PHASE_WORDS, SCOPES, STAT_WORDS, usually } from "../../viz/words";
import { Check, Choice, Color, Entry, Field, NumberField, Slider, ValueList } from "./fields";

type Change = (patch: Partial<Layer>) => void;

function Ticks({ scope, onChange }: { scope: Scope; onChange: (scope: Scope) => void }) {
  const [error, setError] = useState<string | null>(null);
  const start: Record<Scope["kind"], Scope> = {
    cursor: { kind: "cursor" }, upto: { kind: "upto" }, last: { kind: "last", n: 5 }, ticks: { kind: "ticks", expr: "0" }, all: { kind: "all" },
  };
  return (
    <>
      <Choice label="From which ticks" value={scope.kind} options={SCOPES} onChange={(kind) => { setError(null); onChange(start[kind as Scope["kind"]]); }} />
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

function FilterEditor({ filter, column, table, onChange, onRemove }: {
  filter: Filter;
  column: Column | undefined;
  table: Table;
  onChange: (filter: Filter) => void;
  onRemove: () => void;
}) {
  const { column: name, in: only, notIn = [] } = filter;
  const words = column ? columnWords(table, column) : name;
  const listed = column?.type === "category" || only !== undefined || filter.notIn !== undefined;
  const values = useMemo(() => {
    if (!column || !listed) return [];
    // Those chosen at another tick may not be in the table now: they stay as they are.
    const all = new Set<Cell>([...table.rows.map((row) => row[column.name] ?? null), ...(filter.in ?? []), ...(filter.notIn ?? [])]);
    return [...all].sort((a, b) => byName.compare(categoryOf(a), categoryOf(b)));
  }, [column, table, listed, filter.in, filter.notIn]);
  const toggle = (value: Cell, on: boolean) => {
    const change = (list: Cell[], add: boolean) => (add ? [...list, value] : list.filter((v) => v !== value));
    onChange(only ? { column: name, in: change(only, on) } : { column: name, notIn: change(notIn, !on) });
  };
  return (
    <div className="plot-filter">
      <button className="plot-remove" aria-label={`Remove the choice by ${words}`} title="Take all records again" onClick={onRemove}>✕</button>
      {!column && <div className="muted small">There is no such column.</div>}
      {listed ? (
        <ValueList
          label={words} values={values.map((v) => ({ value: v, name: categoryOf(v), on: only ? only.includes(v) : !notIn.includes(v) }))}
          toggle={toggle} all={() => onChange({ column: name })} none={() => onChange({ column: name, in: [] })}
        />
      ) : (
        <div className="fields">
          <NumberField label={`${words} minimum`} value={filter.min} onCommit={(min) => onChange({ ...filter, min })} />
          <NumberField label={`${words} maximum`} value={filter.max} onCommit={(max) => onChange({ ...filter, max })} />
        </div>
      )}
    </div>
  );
}

function StyleEditor({ layer, colored, look, colors, onChange, onPaint, onColor }: {
  layer: Layer;
  /** The column that colors it. */
  colored: Column | undefined;
  /** How it is drawn now: what was not chosen shows as it is. */
  look: Look | undefined;
  /** The categories' colors. */
  colors: Map<string, string> | undefined;
  onChange: (style: LayerStyle) => void;
  /** A color for the layer, and for those of its name. */
  onPaint: (color: string) => void;
  /** A color for a category, in all layers. */
  onColor: (name: string, color: string) => void;
}) {
  const { style, mark } = layer;
  const set = (patch: Partial<LayerStyle>) => onChange({ ...style, ...patch });
  const stroked = mark === "line" || mark === "rule";
  return (
    <div className="fields">
      {(!colored || look?.color !== undefined) && <Color label="Color" value={style.color ?? look?.color ?? "series-1"} onChange={onPaint} />}
      {look?.categories?.map((name) => (
        <div key={name} className="field-inline">
          <Entry label={`Color of ${name}`} type="color" value={colors?.get(name)} onCommit={(color) => onColor(name, color)} /> {name}
        </div>
      ))}
      {colored?.type === "number" && <Choice label="Color ramp" value={style.ramp ?? "blue"} options={[...RAMPS]} onChange={(ramp) => set({ ramp: ramp as LayerStyle["ramp"] })} />}
      <Slider label="Opacity" min={0.05} max={1} step={0.05} value={style.opacity ?? look?.opacity ?? 1} onCommit={(opacity) => set({ opacity })} />
      {(stroked || mark === "point") && <NumberField label="Line width" min={0} max={20} step={0.5} value={style.width} placeholder={String(look?.width ?? "auto")} onCommit={(width) => set({ width })} />}
      {stroked && <Choice label="Line" value={style.dash ?? "solid"} options={[...DASHES]} onChange={(dash) => set({ dash: dash as LayerStyle["dash"] })} />}
      {mark === "point" && (
        <>
          <NumberField label="Marker size" min={1} max={44} value={style.size && diameterOf(style.size)} placeholder={look?.size === undefined ? "auto" : String(diameterOf(look.size))} onCommit={(size) => set({ size: size && areaOf(size) })} />
          {!layer.shape && <Choice label="Marker" value={style.shape ?? "circle"} options={[...SHAPES]} onChange={(shape) => set({ shape: shape as LayerStyle["shape"] })} />}
          <Check label="filled" name="Filled markers" checked={style.filled ?? true} onChange={(filled) => set({ filled })} />
        </>
      )}
    </div>
  );
}

/** What a layer draws and how. */
export function LayerEditor({ layer, name, made, samples, look, colors, onChange, onPaint, onColor }: {
  layer: Layer;
  /** What the lists of layers call it. */
  name: string;
  made: LayerTable;
  samples: StreamSample[];
  look: Look | undefined;
  colors: Map<string, string> | undefined;
  onChange: Change;
  onPaint: (color: string) => void;
  onColor: (name: string, color: string) => void;
}) {
  const { table } = made;
  const sample = samples.find((s) => s.stream.source === layer.source);
  const observed = samples.filter((s) => observationsIn(s.tables) !== undefined && s.stream.source !== layer.source);
  const own = sample?.tables.find((t) => t.name === layer.table);
  const columns = columnNames(table);
  const named = (ref: string | undefined) => (ref === undefined ? undefined : (resolve(table, ref)?.name ?? (ref.startsWith("@") ? undefined : ref)));
  /** A column by its role where it has one, as views write it: so a choice taken back leaves nothing changed. */
  const refTo = (name: string | undefined) => {
    const column = table.columns.find((c) => c.name === name);
    return column ? refOf(table, column) : name;
  };
  const { derive } = layer;
  const compares = derive !== undefined && COMPARES.includes(derive);
  const kinds = own ? kindsOf(own) : [];
  const options = layer.options ?? {};
  // What is usual is not written.
  const setOption = (patch: NonNullable<Layer["options"]>) => onChange({ options: optioned(layer, patch) });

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
  /** The columns whose values have a line each. */
  const apart = new Set(layer.lines.map(named));
  const x2 = !stat && (mark === "bar" || mark === "rule");
  const y2 = mark === "band" || (!stat && mark === "rule");
  const axis = (label: string, key: "x" | "y" | "x2" | "y2") => (
    <Choice label={label} value={named(layer[key])} none="–" options={columns} onChange={(v) => onChange({ [key]: refTo(v) })} />
  );
  return (
    <div className="plot-layer-body" role="group" aria-label={name}>
      <div className="fields plot-lines">
        <Field label="Name in the legend" type="text" value={layer.name} placeholder={layer.table} onCommit={(name) => onChange({ name: name || undefined })} />
        <Choice label="Data from" value={layer.source} options={samples.map((s) => s.stream.source)} onChange={(source) => draw(samples.find((s) => s.stream.source === source), undefined)} />
        <Choice label="Records" value={layer.table} options={(sample?.tables ?? []).map((t) => ({ value: t.name, label: t.label === t.name ? t.name : `${t.label} (${t.name})` }))} onChange={(name) => draw(sample, name)} />
        <Choice
          label="Compute" value={layer.derive} none="nothing: as they are"
          options={DERIVATIONS.map((d) => ({ value: d, label: DERIVED_WORDS[d] }))}
          onChange={(derive) => draw(sample, layer.table, derive as Layer["derive"])}
        />
        {compares && <Choice label="Compare with" value={layer.against} none="–" options={observed.map((s) => s.stream.source)} onChange={(against) => onChange({ against, againstType: observed.find((s) => s.stream.source === against)?.stream.type ?? undefined })} />}
        {derive && derive !== "pairs" && kinds.length > 1 && (
          <Choice label="Kind of prediction" value={options.kind} none={usually(usualKind(own!, derive) ?? "any")} options={kinds} onChange={(kind) => setOption({ kind })} />
        )}
        {layer.derive && !["pairs", "residuals"].includes(layer.derive) && own?.columns.some((c) => c.role === "candidate") && (
          <Check label="One ensemble for each candidate" checked={options.pool === false} onChange={(each) => setOption({ pool: each ? false : undefined })} />
        )}
        {compares && (
          <>
            <Choice
              label="Compare" value={options.phase === usualPhase(derive) ? undefined : options.phase} none={usually(PHASE_WORDS[usualPhase(derive)])}
              options={Object.entries(PHASE_WORDS).filter(([value]) => value !== usualPhase(derive)).map(([value, label]) => ({ value, label }))}
              onChange={(phase) => setOption({ phase: phase as NonNullable<Layer["options"]>["phase"] })}
            />
            <Check label="only observations up to the cursor" checked={options.knownOnly ?? false} onChange={(on) => setOption({ knownOnly: on || undefined })} />
          </>
        )}
        {layer.derive === "ensemble" && <Check label="only the latest forecast of each" checked={options.latest ?? false} onChange={(on) => setOption({ latest: on || undefined })} />}
        {layer.derive === "pairs" && <NumberField label="Parameters paired" min={2} max={8} step={1} value={options.parameters ?? PAIRED} onCommit={(parameters) => setOption({ parameters: parameters === PAIRED ? undefined : parameters })} />}
        <Ticks scope={layer.ticks} onChange={(ticks) => onChange({ ticks })} />
      </div>
      <h4>How it is shown</h4>
      <div className="fields plot-lines">
        <Choice label="Mark" value={layer.mark} options={MARKS.map((m) => ({ value: m, label: MARK_WORDS[m] }))} onChange={(mark) => onChange({ mark: mark as Layer["mark"] })} />
        {axis("Across (X)", "x")}
        {x2 && axis("X to", "x2")}
        {layer.mark !== "histogram" && axis("Up (Y)", "y")}
        {y2 && axis("Y to", "y2")}
        <Choice label="Color by" value={named(layer.color)} none="one color" options={columns} onChange={(color) => onChange({ color: refTo(color) })} />
        {layer.mark === "point" && <Choice label="Shape by" value={named(layer.shape)} none="one shape" options={columns} onChange={(shape) => onChange({ shape: refTo(shape) })} />}
        {mark !== "histogram" && mark !== "band" && (
          <Choice label={mark === "heatmap" ? "Several records in one cell" : "Combine records by"} value={layer.stat} none={mark === "heatmap" ? "draw each, the last on top" : "no: draw each"} options={STATS.map((s) => ({ value: s, label: STAT_WORDS[s] }))} onChange={(stat) => onChange({ stat: stat as Layer["stat"] })} />
        )}
        {(layer.bins !== undefined || takesBins(layer, table)) && (
          <NumberField label="Bins" min={1} max={500} step={1} value={layer.bins} placeholder={mark === "histogram" ? String(DEFAULT_BINS) : "none"} onCommit={(bins) => onChange({ bins })} />
        )}
      </div>
      {(layer.mark === "line" || layer.mark === "band") && (
        <details>
          <summary>A separate {layer.mark} for each: {table.columns.filter((c) => apart.has(c.name)).map((c) => columnWords(table, c)).join(", ") || "color only"}</summary>
          <div className="plot-values">
            {columns.map(({ value, label }) => {
              const others = layer.lines.filter((ref) => named(ref) !== value);
              return <Check key={value} label={label} name={`A separate ${layer.mark} for each ${label}`} checked={apart.has(value)} onChange={(add) => onChange({ lines: add ? [...others, refTo(value)!] : others })} />;
            })}
          </div>
        </details>
      )}
      <h4>Only some records</h4>
      {layer.filters.map((filter, i) => (
        <FilterEditor
          key={`${filter.column} ${i}`} filter={filter} column={resolve(table, filter.column)} table={table}
          onChange={(f) => onChange({ filters: layer.filters.map((other, n) => (n === i ? f : other)) })}
          onRemove={() => onChange({ filters: layer.filters.filter((_, n) => n !== i) })}
        />
      ))}
      <Choice label="Choose by" value={undefined} none="choose a column…" options={columns} onChange={(column) => column && onChange({ filters: [...layer.filters, { column: refTo(column)! }] })} />
      <h4>Look</h4>
      <StyleEditor layer={layer} colored={resolve(table, layer.color)} look={look} colors={colors} onChange={(style) => onChange({ style })} onPaint={onPaint} onColor={onColor} />
    </div>
  );
}

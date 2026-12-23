// The settings that a plot's quick panel offers: what is shown, how it is arranged and how its
// layers look. They follow from the plot, its tables and the roles of their columns; none knows a
// view or a message type. Each gives the plot as it is after a change.
import { candidatesApart, kindsOf, levelsOf, PAIRED, usualKind, usualPhase } from "./compare";
import { layerLabel, type Compiled } from "./compile";
import { leading, type ColumnRef, type Filter, type Layer, type PlotDoc, type Ramp } from "./doc";
import { streamsOf, type LayerTable } from "./layers";
import { categoryOf, DEFAULT_BINS, refOf, resolve } from "./rows";
import { fixedBy, mostAlike, TICK, valuesIn, type Cell, type Column, type Table } from "./table";
import { byName, MOST_COLORS } from "./colors";
import { fromView, goesOn, type StreamSample } from "./views";
import { columnChoices, columnWords, layerNames, PHASE_WORDS, SCOPES, scopeWords, usually } from "./words";

export interface Drawing {
  plot: PlotDoc;
  /** The layers' tables; empty ones for layers that are hidden or load. */
  tables: LayerTable[];
  samples: StreamSample[];
  compiled?: Compiled;
  /** What its view opened with: its choices stay on offer. */
  original?: PlotDoc;
}

interface Named {
  label: string;
}

export interface ChoiceSetting extends Named {
  kind: "choice";
  value?: string;
  /** The text of the choice of none, when there is one. */
  none?: string;
  options: Array<{ value: string; label: string }>;
  set: (value: string | undefined) => PlotDoc;
}

export interface NumberSetting extends Named {
  kind: "number";
  value?: number;
  placeholder?: string;
  min: number;
  max: number;
  set: (value: number | undefined) => PlotDoc;
}

export interface CheckSetting extends Named {
  kind: "check";
  on: boolean;
  /** Why it would leave nothing to draw. */
  lacks?: string;
  set: (on: boolean) => PlotDoc;
}

export interface ValuesSetting extends Named {
  kind: "values";
  values: Array<{ value: Cell; name: string; on: boolean; lacks?: string }>;
  toggle: (value: Cell, on: boolean) => PlotDoc;
  all?: () => PlotDoc;
  none?: () => PlotDoc;
}

export type Setting = ChoiceSetting | NumberSetting | CheckSetting | ValuesSetting;

export interface LayerRow {
  id: string;
  name: string;
  hidden: boolean;
  /** Its color, unless a column colors it. */
  color?: string;
  /** Its ramp, when it is colored by numbers. */
  ramp?: Ramp;
  opacity?: number;
  size?: number;
  width?: number;
}

export interface Settings {
  shown: Setting[];
  look: Setting[];
  arrangement: Setting[];
  rows: LayerRow[];
  /** The categories that have colors of their own. */
  colors: Array<{ name: string; color: string }>;
}

/** Values are listed for these, whether or not they part the panels or the colors. */
const LISTED = ["@variable", "@series"];
const LISTS: Record<string, string> = {
  "@variable": "Variables", "@series": "Series", "@kind": "Kinds of prediction", "@status": "Statuses", "@parameter": "Parameters",
  "@metric": "Metrics", "@basis": "Based on", "@candidate": "Candidates", "@censoring": "Censoring", phase: "Forecasts and fits", field: "Numbers",
};

type Options = NonNullable<Layer["options"]>;
/** Tables of an ensemble: they know no candidates unless each has one of its own. */
const POOLED: Array<Layer["derive"]> = ["intervals", "center", "ensemble", "pit", "coverage"];

/** A layer with what there is to know about its columns. */
interface Known {
  layer: Layer;
  /** The table it draws, once there is one. */
  drawn?: Table;
  /** The table of its messages that it is made of. */
  raw?: Table;
}

const without = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

/** The plot with these layers changed. */
export function patched(plot: PlotDoc, change: (layer: Layer) => Partial<Layer> | undefined): PlotDoc {
  return { ...plot, layers: plot.layers.map((layer) => (without({ ...layer, ...change(layer) }))) };
}

/** A layer's options with these changed; those that are undefined are as usual. */
export function optioned(layer: Layer, options: Options): Options | undefined {
  const next = without({ ...layer.options, ...options });
  return Object.keys(next).length > 0 ? next : undefined;
}

function withOptions(plot: PlotDoc, on: (layer: Layer) => boolean, options: Options): PlotDoc {
  return patched(plot, (layer) => (on(layer) ? { options: optioned(layer, options) } : undefined));
}

/** Whether a column has one value along each of a layer's lines. */
const alongLines = (table: Table, layer: Layer, column: Column) =>
  fixedBy(table, layer.lines.flatMap((ref) => resolve(table, ref)?.name ?? []), column.name);

// ---------------------------------------------------------------------------------------------
// The values shown

/** Whether the table that a layer is computed as has a column of its messages, of this role. */
const keeps = ({ derive, options }: Layer, ref: ColumnRef) =>
  ref === "@series" || ref === "@variable" || (ref === "@candidate" && (options?.pool === false || !POOLED.includes(derive!)));

/** The column of a layer that a reference names; a role is found in the messages, too, where the layer has them all. */
function columnOf({ layer, drawn, raw }: Known, ref: ColumnRef): { table: Table; column: Column } | undefined {
  for (const table of [drawn, !layer.derive || (!drawn && keeps(layer, ref)) ? raw : undefined]) {
    const column = resolve(table, ref);
    if (table && column) return { table, column };
  }
  return undefined;
}

/** The same reference for the same column, whether it was named by its role or not. */
function usual(known: Known[], ref: ColumnRef): ColumnRef {
  for (const layer of known) {
    const found = columnOf(layer, ref);
    if (found) return refOf(found.table, found.column);
  }
  return ref;
}

const chooses = (filter: Filter) => filter.in !== undefined || filter.notIn !== undefined;
const passes = (filter: Filter, value: Cell) => (filter.in?.includes(value) ?? true) && !filter.notIn?.includes(value);

function lets(filter: Filter, value: Cell, on: boolean): Filter[] {
  const change = (list: Cell[] | undefined, add: boolean) => (list && add ? [...list.filter((v) => v !== value), value] : list?.filter((v) => v !== value));
  const next = without({ ...filter, in: change(filter.in, on), notIn: filter.in ? filter.notIn : change(filter.notIn ?? [], !on) });
  if (next.notIn?.length === 0) delete next.notIn;
  return chooses(next) || next.min !== undefined || next.max !== undefined ? [next] : [];
}

/** A filter without the list of what it lets through, if anything is left of it. */
function lessIn(filter: Filter): Filter[] {
  const rest = without({ ...filter, in: undefined });
  return rest.notIn || rest.min !== undefined || rest.max !== undefined ? [rest] : [];
}

function checklist(plot: PlotDoc, known: Known[], ref: ColumnRef): ValuesSetting | undefined {
  // Pairs are made before their filters: to leave out a parameter leaves panels empty.
  const having = known.flatMap((k) => (k.layer.derive === "pairs" ? [] : [{ ...k, found: columnOf(k, ref) }])).filter((k) => k.found);
  if (having.length === 0) return undefined;
  const mine = (filter: Filter) => chooses(filter) && usual(known, filter.column) === ref;
  const filters = having.flatMap((k) => k.layer.filters.filter(mine));
  if (filters.length === 0 && !having.some((k) => k.found!.column.type === "category")) return undefined;
  const values = new Set(having.flatMap(({ layer, drawn, raw }) => {
    const from = (table: Table | undefined) => {
      const column = resolve(table, ref);
      return column ? [...valuesIn(table!, column.name)] : [];
    };
    return [...from(drawn), ...(!layer.derive || keeps(layer, ref) ? from(raw) : [])];
  }));
  // A filter that leaves out nothing there is, as a view's own may, needs no mention.
  if (values.size < 2 && [...values].every((value) => filters.every((filter) => passes(filter, value)))) return undefined;
  const about = having.filter((k) => k.layer.mark !== "rule");
  const isOn = (value: Cell) => about.some((k) => k.layer.filters.filter(mine).every((filter) => passes(filter, value)));
  // By its role, a column is there in other tables as well, now or once they are loaded.
  const concerns = (layer: Layer) => ref.startsWith("@") || having.some((k) => k.layer.id === layer.id);
  const change = (next: (filters: Filter[]) => Filter[]) =>
    patched(plot, (layer) => (concerns(layer) ? { filters: next(layer.filters) } : undefined));
  const toggled = (list: Filter[], value: Cell, on: boolean): Filter[] => {
    if (!on && !list.some(mine)) return [...list, { column: ref, notIn: [value] }];
    let done = false;
    return list.flatMap((filter) => {
      if (!mine(filter) || (!on && done)) return [filter];
      done = true;
      return lets(filter, value, on);
    });
  };
  return {
    kind: "values",
    label: LISTS[ref] ?? columnWords(having[0].found!.table, having[0].found!.column),
    values: [...values].sort((a, b) => byName.compare(categoryOf(a), categoryOf(b))).map((value) => ({ value, name: categoryOf(value), on: isOn(value) })),
    toggle: (value, on) => change((list) => toggled(list, value, on)),
    all: () => change((list) => [...values].reduce((now, value) => toggled(now, value, true), list.filter((f) => !(mine(f) && f.in)))),
    // What the view leaves out it still does once some are chosen again.
    none: () => change((list) => [...list.flatMap((f) => (mine(f) ? lessIn(f) : [f])), { column: ref, in: [] }]),
  };
}

function checklists(plot: PlotDoc, known: Known[]): Setting[] {
  const parting = [plot.facet.wrap, plot.facet.column, plot.facet.row, ...plot.layers.map((l) => l.color)].flatMap((ref) => ref ?? []);
  const filtering = plot.layers.flatMap((l) => l.filters.filter(chooses).map((f) => f.column));
  const refs = new Set([...LISTED, ...parting, ...filtering].map((ref) => usual(known, ref)));
  return [...refs].flatMap((ref) => checklist(plot, known, ref) ?? []);
}

// ---------------------------------------------------------------------------------------------
// What is computed

/** Whether a layer draws lines through its rows; a statistic makes one value of those at one place. */
const isLine = (layer: Layer) => (layer.mark === "line" || layer.mark === "band") && !layer.stat;

function ticksSetting(plot: PlotDoc, known: Known[], lead: Layer): Setting[] {
  const scope = JSON.stringify(lead.ticks);
  const those = plot.layers.filter((l) => l.source === lead.source && JSON.stringify(l.ticks) === scope);
  // Bars of several messages would cover each other.
  if (those.some((l) => l.mark === "bar" && !l.stat && !l.derive)) return [];
  const options = SCOPES.filter(({ value }) => value === "cursor" || value === "upto" || value === "all");
  // Messages that go on where the last one ended make one line, as do those that give a point each:
  // told apart by their ticks, each of its points would stand alone.
  const together = (layer: Layer) => {
    if (layer.derive === "pit" || layer.derive === "coverage") return true; // taken over all messages
    const { drawn, raw } = known.find((k) => k.layer === layer)!;
    const table = drawn ?? (layer.derive ? undefined : raw);
    const x = resolve(table, layer.x);
    if (!table || !x) return false;
    if (fixedBy(table, [TICK], x.name)) return true;
    return !layer.derive && goesOn(table, layer.lines.flatMap((ref) => resolve(table, ref)?.name ?? []).filter((name) => name !== TICK));
  };
  const other = options.some((o) => o.value === lead.ticks.kind) ? [] : [{ value: lead.ticks.kind, label: scopeWords(lead.ticks) }];
  return [{
    kind: "choice", label: "From which ticks", value: lead.ticks.kind, options: [...options, ...other],
    set: (kind) =>
      patched(plot, (layer) => {
        if (!those.includes(layer) || kind === undefined || kind === layer.ticks.kind) return undefined;
        const joins = isLine(layer) && layer.ticks.kind === "cursor" && layer.x !== TICK && !together(layer);
        return {
          ticks: { kind: kind as "cursor" | "upto" | "all" },
          ...(joins && !layer.lines.includes(TICK) ? { lines: [...layer.lines, TICK] } : {}),
        };
      }),
  }];
}

/** Whether a layer's X can be binned: a histogram's, or that of a statistic over a number. */
export function takesBins(layer: Layer, table: Table | undefined): boolean {
  const { mark, stat } = layer;
  const upright = mark === "histogram" || (stat !== undefined && mark !== "heatmap" && mark !== "band" && resolve(table, layer.y)?.type !== "category");
  return upright && resolve(table, layer.x)?.type === "number";
}

/** The most members that an ensemble drawn now has. */
function membersIn(known: Known[]): number | undefined {
  const counts = known.flatMap(({ layer, drawn }) => (drawn && (layer.derive === "intervals" || layer.derive === "center") ? drawn.rows.map((row) => row.members) : []));
  return counts.reduce<number | undefined>((most, n) => (typeof n === "number" && n > (most ?? 0) ? n : most), undefined);
}

function computedSettings(plot: PlotDoc, known: Known[], raw: Table | undefined, lead: Layer): Setting[] {
  const settings: Setting[] = [];
  const derived = plot.layers.filter((l) => l.source === lead.source && l.derive !== undefined && l.derive !== "pairs");
  const isOf = (layers: Layer[]) => (layer: Layer) => layers.includes(layer);
  const kinds = raw && derived.length > 0 ? kindsOf(raw) : [];
  const kind = derived[0]?.options?.kind;
  if (raw && derived.length > 0 && (kinds.length > 1 || kind !== undefined)) {
    settings.push({
      kind: "choice", label: "Kind of prediction", value: kind, none: usually(usualKind(raw, derived[0].derive!) ?? "any"),
      options: kinds.map((kind) => ({ value: kind, label: kind })), set: (kind) => withOptions(plot, isOf(derived), { kind }),
    });
  }
  const intervals = derived.filter((l) => l.derive === "intervals");
  const members = membersIn(known.filter((k) => k.layer.source === lead.source));
  const levels = raw && intervals.length > 0 ? levelsOf(raw, intervals[0].options, members) : [];
  if (levels.length > 0) {
    const usual = levelsOf(raw!, { ...intervals[0].options, levels: undefined }, members).filter((l) => l.on).map((l) => l.level);
    settings.push({
      kind: "values", label: "Intervals", values: levels.map(({ level, on, lacks }) => ({ value: level, name: `${level}%`, on, ...(lacks ? { lacks } : {}) })),
      toggle: (value, on) => {
        const next = levels.filter((l) => (l.level === value ? on : l.on)).map((l) => l.level);
        return withOptions(plot, isOf(intervals), { levels: next.join() === usual.join() ? undefined : next });
      },
    });
  }
  const pooled = derived.filter((l) => POOLED.includes(l.derive!));
  const apart = raw && pooled.length > 0 ? candidatesApart(raw, pooled[0].options) : undefined;
  if (apart) {
    settings.push({
      kind: "check", label: "One ensemble for each candidate", on: pooled[0].options?.pool === false, ...apart,
      set: (on) => withOptions(plot, isOf(pooled), { pool: on ? false : undefined }),
    });
  }
  // Where colors tell forecasts from fits, the checklist chooses.
  const compared = derived.filter((l) => l.derive === "residuals" || l.derive === "ensemble");
  if (compared.length > 0 && !plot.layers.some((l) => l.color === "phase")) {
    const standard = usualPhase(compared[0].derive!);
    settings.push({
      kind: "choice", label: "Compare", value: compared[0].options?.phase ?? standard,
      options: Object.entries(PHASE_WORDS).map(([value, label]) => ({ value, label: value === standard ? usually(label) : label })),
      set: (phase) => withOptions(plot, isOf(compared), { phase: phase === standard ? undefined : (phase as Options["phase"]) }),
    });
  }
  const paired = plot.layers.filter((l) => l.derive === "pairs");
  if (paired.length > 0) {
    settings.push({
      kind: "number", label: "Parameters paired", value: paired[0].options?.parameters ?? PAIRED, min: 2, max: 8,
      set: (parameters) => withOptions(plot, isOf(paired), { parameters: parameters === PAIRED ? undefined : parameters }),
    });
  }
  const binned = known.filter((k) => k.layer.bins !== undefined || takesBins(k.layer, k.drawn ?? (k.layer.derive ? undefined : k.raw))).map((k) => k.layer);
  if (binned.length > 0) {
    settings.push({
      kind: "number", label: "Bins", value: binned[0].bins, min: 1, max: 500,
      placeholder: binned[0].mark === "histogram" ? String(DEFAULT_BINS) : "none",
      set: (bins) => patched(plot, (layer) => (binned.includes(layer) ? { bins } : undefined)),
    });
  }
  return settings;
}

// ---------------------------------------------------------------------------------------------
// The arrangement

/** What a layer is computed as: intervals and the median between them go together. */
const family = ({ derive }: Layer) => (derive === "center" ? "intervals" : derive);

function colorSetting(plot: PlotDoc, main: Known[], original: PlotDoc | undefined): Setting[] {
  const tables = main.flatMap((k) => k.drawn ?? (k.layer.derive ? [] : (k.raw ?? [])));
  if (main.length === 0 || tables.length < main.length) return [];
  // A color by a column that the messages have not is one color: as candidates for the quantiles of all.
  const colored = main.filter((k) => k.layer.color !== undefined && columnOf(k, k.layer.color));
  const now = colored.length > 0 ? usual(main, colored[0].layer.color!) : undefined;
  const fits = (ref: ColumnRef) =>
    main.every(({ layer }, i) => {
      const column = resolve(tables[i], ref);
      if (!column) return false;
      const values = valuesIn(tables[i], column.name).size;
      if (values < 2 || (column.type === "category" && values > MOST_COLORS)) return false;
      if (column.type === "number" && (layer.stat || layer.mark === "histogram")) return false;
      return layer.stat || (layer.mark !== "line" && layer.mark !== "band") || alongLines(tables[i], layer, column);
    });
  const first = original?.layers.flatMap((l) => (l.color && main.some((k) => k.layer.id === l.id) ? [usual(main, l.color)] : [])) ?? [];
  const offered = tables[0].columns.filter((column) => {
    const ref = refOf(tables[0], column);
    return ref === now || first.includes(ref) || fits(ref);
  });
  if (offered.length === 0) return [];
  const options = columnChoices(tables[0], offered);
  // Those of the color there is; where there is none, those that no color was chosen for.
  const plain = main.filter((k) => k.layer.style.color === undefined);
  const those = colored.length > 0 ? colored.filter((k) => usual(main, k.layer.color!) === now) : plain.length > 0 ? plain : main;
  const ids = new Set(those.map((k) => k.layer.id));
  // A color of the view that this run has no column for draws one color, too, and serves other runs.
  const idle = ({ id }: Layer) => {
    const color = original?.layers.find((l) => l.id === id)?.color;
    return main.some((k) => k.layer.id === id && color && !columnOf(k, color)) ? color : undefined;
  };
  const heat = main.some((k) => k.layer.mark === "heatmap");
  return [{
    kind: "choice", label: "Color by", value: now, ...(heat ? {} : { none: "one color" }), options,
    set: (color) => patched(plot, (layer) => (ids.has(layer.id) && !(heat && color === undefined) ? { color: color ?? idle(layer) } : undefined)),
  }];
}

/** What the axes of a layer can show and still have something to draw: numbers, categories, or either. */
function axesOf(layer: Layer, table: Table): Record<"x" | "y", Column["type"] | undefined> {
  const { mark, stat } = layer;
  const [x, y] = [resolve(table, layer.x)?.type, resolve(table, layer.y)?.type];
  const lengths = mark === "bar" || (stat !== undefined && mark !== "heatmap");
  // Lying bars: the categories are on Y, as the statistic of X needs them to be.
  if (lengths && x === "number" && y === "category") return { x: "number", y: "category" };
  return { x: undefined, y: lengths || mark === "line" || mark === "band" ? "number" : undefined };
}

function axisSettings(plot: PlotDoc, main: Known[], table: Table | undefined): Setting[] {
  const lead = main[0]?.layer;
  if (!lead || lead.derive || !table || fromView(plot)) return [];
  const types = axesOf(lead, table);
  const axis = (key: "x" | "y", label: string): Setting => {
    const now = resolve(table, lead[key]);
    const same = new Set(main.filter((k) => resolve(table, k.layer[key])?.name === now?.name).map((k) => k.layer.id));
    return {
      kind: "choice", label, value: now && refOf(table, now),
      options: columnChoices(table, table.columns.filter((column) => column === now || types[key] === undefined || column.type === types[key])),
      set: (ref) => patched(plot, (layer) => (same.has(layer.id) && ref !== undefined ? { [key]: ref } : undefined)),
    };
  };
  return [axis("x", "Across (X)"), ...(lead.mark === "histogram" || lead.stat === "count" ? [] : [axis("y", "Up (Y)")])];
}

function panelSettings(plot: PlotDoc, known: Known[], table: Table | undefined, { compiled, original }: Drawing): Setting[] {
  const { wrap, column, row } = plot.facet;
  const settings: Setting[] = [];
  if (table && column === undefined && row === undefined) {
    const now = wrap && usual(known, wrap);
    const first = original?.facet.wrap && usual(known, original.facet.wrap);
    const options = columnChoices(table, table.columns.filter((c) => {
      const ref = refOf(table, c);
      const values = valuesIn(table, c.name).size;
      return ref === now || ref === first || (c.type === "category" && values > 1 && values <= 100);
    }));
    // The lines that only the panels told apart are told apart in one panel, too.
    const joined = (layer: Layer, ref: ColumnRef | undefined) => {
      const { drawn, raw } = known.find((k) => k.layer === layer)!;
      const own = drawn ?? (layer.derive ? undefined : raw);
      const [from, x] = [resolve(own, now), resolve(own, layer.x)];
      if (!isLine(layer) || !own || !from || !x) return false;
      const names = [x.name, ...[ref, layer.color, ...layer.lines].flatMap((r) => resolve(own, r)?.name ?? [])];
      return mostAlike(own, names) > mostAlike(own, [...names, from.name]);
    };
    if (options.length > 0) {
      settings.push({
        kind: "choice", label: "A panel for each", value: now, none: "no: one panel", options,
        set: (ref) => ({
          ...patched(plot, (layer) => (ref !== now && joined(layer, ref) ? { lines: [...layer.lines, now!] } : undefined)),
          facet: without({ ...plot.facet, wrap: ref }),
        }),
      });
    }
  }
  if ((wrap ?? column ?? row) === undefined || !compiled) return settings;
  for (const [axis, free] of [["x", "freeX"], ["y", "freeY"]] as const) {
    if (compiled.discrete[axis] !== false) continue;
    settings.push({ kind: "check", label: `Same ${axis.toUpperCase()} range in every panel`, on: !plot[free], set: (on) => ({ ...plot, [free]: !on }) });
  }
  return settings;
}

// ---------------------------------------------------------------------------------------------
// The look

// A marker's size is its area in a plot, as Vega has it; people choose diameters, in pixels.
export const diameterOf = (area: number) => Math.round(Math.sqrt(area) * 10) / 10;
export const areaOf = (diameter: number) => Math.round(diameter ** 2 * 100) / 100;

/** The plot with a color for a layer, and for those of its name: they share one entry in the legend. */
export function painted(plot: PlotDoc, id: string, color: string): PlotDoc {
  const layer = plot.layers.find((l) => l.id === id);
  if (!layer) return plot;
  const name = layerLabel(layer);
  return patched(plot, (l) => (layerLabel(l) === name ? { style: { ...l.style, color } } : undefined));
}

function rowsOf({ plot, tables, compiled }: Drawing): LayerRow[] {
  const names = layerNames(plot.layers);
  return plot.layers.map((layer, i) => {
    const look = compiled?.looks[i];
    const numbers = resolve(tables[i]?.table, layer.color)?.type === "number";
    return without({
      id: layer.id,
      name: names[i],
      hidden: layer.hidden ?? false,
      color: look?.color,
      ramp: numbers ? (layer.style.ramp ?? "blue") : undefined,
      opacity: look?.opacity,
      size: look?.size,
      width: look?.width,
    });
  });
}

export function settingsOf(drawing: Drawing): Settings {
  const { plot, tables, samples, compiled, original } = drawing;
  const lead = leading(plot);
  if (!lead) return { shown: [], look: [], arrangement: [], rows: [], colors: [] };
  const streamOf = streamsOf(plot, samples.map((s) => s.stream));
  const known = plot.layers.map((layer, i): Known => {
    const drawn = tables[i]?.table;
    const sample = samples.find((s) => s.stream === streamOf(layer.source, layer.type));
    return { layer, drawn: drawn?.columns.length ? drawn : undefined, raw: sample?.tables.find((t) => t.name === layer.table) };
  });
  const own = known.find((k) => k.layer === lead)!;
  const table = own.drawn ?? (lead.derive ? undefined : own.raw);
  const main = known.filter(({ layer }) => !layer.hidden && layer.mark !== "rule" && layer.source === lead.source && layer.table === lead.table && family(layer) === family(lead));
  const names = [...new Set((compiled?.looks ?? []).flatMap((look) => look?.categories ?? []))].sort(byName.compare);
  return {
    shown: [...checklists(plot, known), ...ticksSetting(plot, known, lead), ...computedSettings(plot, known, own.raw, lead)],
    look: colorSetting(plot, main, original),
    arrangement: [...axisSettings(plot, main, table), ...panelSettings(plot, known, table, drawing)],
    rows: rowsOf(drawing),
    colors: names.flatMap((name) => (compiled!.colors.has(name) ? [{ name, color: compiled!.colors.get(name)! }] : [])),
  };
}


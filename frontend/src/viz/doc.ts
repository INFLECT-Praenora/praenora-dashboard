// A plot as a document: layers over tables, their axes and panels, and how they look. It is kept in
// the Plot panel's dockview parameters, so layouts and layout files carry it: read it with
// `readPlot`, since a layout may hold anything.
import type { CompareOptions } from "./compare";
import type { Scope } from "./scope";
import type { Cell } from "./table";

/** A column by name, or by what it means in the layer's table: `@time`, `@variable`. */
export type ColumnRef = string;

export const MARKS = ["line", "point", "bar", "band", "histogram", "heatmap", "rule"] as const;
export type Mark = (typeof MARKS)[number];

export const STATS = ["mean", "median", "min", "max", "count", "rms", "mae"] as const;
export type Stat = (typeof STATS)[number];

export const DERIVATIONS = ["intervals", "center", "residuals", "ensemble", "pit", "coverage", "pairs"] as const;
/** A table computed from another (compare.ts). */
export type Derivation = (typeof DERIVATIONS)[number];

export const SHAPES = ["circle", "square", "triangle-up", "triangle-down", "diamond", "cross"] as const;
export const DASHES = ["solid", "dashed", "dotted"] as const;
/** Color ramps for numbers (theme.ts). */
export const RAMPS = ["blue", "orange", "viridis", "blue–red"] as const;
export type Ramp = (typeof RAMPS)[number];

/** The most that is read of a document: far beyond what can be told apart. */
export const MAX_LAYERS = 40;
export const MAX_REFERENCES = 60;
const MAX_PARTS = 100;
const MAX_LEVELS = 50;

export interface Filter {
  column: ColumnRef;
  /** Only these values. */
  in?: Cell[];
  /** All values but these, so that values which come later are shown. */
  notIn?: Cell[];
  min?: number;
  max?: number;
}

/** How a layer looks; what is left out is chosen for it. */
export interface LayerStyle {
  /** The color of a layer that is not colored by a column. */
  color?: string;
  /** The ramp of a layer colored by numbers. */
  ramp?: Ramp;
  opacity?: number;
  width?: number;
  dash?: (typeof DASHES)[number];
  size?: number;
  shape?: (typeof SHAPES)[number];
  filled?: boolean;
}

export interface Layer {
  id: string;
  name?: string;
  hidden?: boolean;
  source: string;
  /** The type of the source's messages: another run may have it under another source. */
  type?: string;
  table: string;
  /** Computes another table from it. */
  derive?: Derivation;
  /** The source of the observations it is compared with. */
  against?: string;
  /** Their type, as `type`. */
  againstType?: string;
  options?: Omit<CompareOptions, "known"> & { knownOnly?: boolean; parameters?: number };
  ticks: Scope;
  filters: Filter[];
  mark: Mark;
  x?: ColumnRef;
  x2?: ColumnRef;
  y?: ColumnRef;
  y2?: ColumnRef;
  color?: ColumnRef;
  shape?: ColumnRef;
  /** A line for each combination of these. */
  lines: ColumnRef[];
  stat?: Stat;
  /** Bins of x, for a histogram or before a statistic. */
  bins?: number;
  style: LayerStyle;
}

export interface Axis {
  title?: string;
  log?: boolean;
  min?: number;
  max?: number;
  /** Categories in order of the other axis's values instead of by name. */
  byValue?: boolean;
  /** The most categories shown: the first by value, or else those with the most records. */
  limit?: number;
}

export type Reference = { axis: "x" | "y"; at: number; label?: string } | { axis: "diagonal"; label?: string };

export interface PlotStyle {
  fontSize: number;
  legend: boolean;
  grid: boolean;
  /** The height of a panel in pixels; it fills the tab otherwise. */
  height?: number;
  /** Colors chosen for categories: a category has one color in all layers. */
  colors?: Record<string, string>;
}

/** A saved view as it was read: another may have changed it since. */
export interface SavedAs {
  id: string;
  /** Its `updated_at`. */
  at: string;
}

export interface PlotDoc {
  version: 1;
  /** The view it was made from. */
  view?: string;
  /** The saved view it was opened from, or saved as. */
  saved?: SavedAs;
  title: string;
  layers: Layer[];
  facet: { column?: ColumnRef; row?: ColumnRef; wrap?: ColumnRef; limit?: number };
  x: Axis;
  y: Axis;
  freeX: boolean;
  freeY: boolean;
  references: Reference[];
  style: PlotStyle;
}

export const PLOT_STYLE: PlotStyle = { fontSize: 11, legend: true, grid: true };
let made = 0;

export function newLayer(fields: Partial<Layer> & Pick<Layer, "source" | "table" | "mark">): Layer {
  made += 1;
  return { id: `l${made}`, ticks: { kind: "cursor" }, filters: [], lines: [], style: {}, ...fields };
}

export function newPlot(fields: Partial<PlotDoc> = {}): PlotDoc {
  const { style, ...rest } = fields;
  return {
    version: 1, title: "", layers: [], facet: {}, x: {}, y: {}, freeX: false, freeY: false, references: [],
    ...rest,
    style: { ...PLOT_STYLE, ...style },
  };
}

/** The layer that a plot is about: its first visible one that is no reference line. */
export function leading({ layers }: Pick<PlotDoc, "layers">): Layer | undefined {
  return layers.find((l) => !l.hidden && l.mark !== "rule") ?? layers.find((l) => l.mark !== "rule") ?? layers[0];
}

// ---------------------------------------------------------------------------------------------
// Reading a document that may hold anything

type Fields = Record<string, unknown>;

const isFields = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" ? v : undefined);
const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const number = (v: unknown, low = -Infinity, high = Infinity) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(high, Math.max(low, v)) : undefined;
const oneOf = <T extends string>(v: unknown, values: readonly T[]) => values.find((x) => x === v);
const whole = (v: unknown, low: number, high: number) => {
  const n = number(v, low, high);
  return n === undefined ? undefined : Math.round(n);
};
const list = (v: unknown, most = MAX_PARTS) => (Array.isArray(v) ? v.slice(0, most) : []);
const color = (v: unknown) =>
  typeof v === "string" && /^(series-[1-8]|ink|muted|#[0-9a-f]{6})$/i.test(v) ? v.toLowerCase() : undefined;

/** Without the fields that are undefined. */
function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function readScope(value: unknown): Scope {
  const v = isFields(value) ? value : {};
  const n = whole(v.n, 1, 1e6);
  if (v.kind === "upto" || v.kind === "all") return { kind: v.kind };
  if (v.kind === "last" && n !== undefined) return { kind: "last", n };
  if (v.kind === "ticks" && typeof v.expr === "string") return { kind: "ticks", expr: v.expr };
  return { kind: "cursor" };
}

function readFilter(value: unknown): Filter[] {
  if (!isFields(value) || typeof value.column !== "string") return [];
  const cells = (v: unknown) =>
    Array.isArray(v) ? v.filter((c): c is Cell => c === null || ["string", "number", "boolean"].includes(typeof c)) : undefined;
  return [defined({ column: value.column, in: cells(value.in), notIn: cells(value.notIn), min: number(value.min), max: number(value.max) })];
}

function readStyle(value: unknown): LayerStyle {
  const v = isFields(value) ? value : {};
  return defined({
    color: color(v.color),
    ramp: oneOf(v.ramp, RAMPS),
    opacity: number(v.opacity, 0, 1),
    width: number(v.width, 0, 20),
    dash: oneOf(v.dash, DASHES),
    size: number(v.size, 1, 2000),
    shape: oneOf(v.shape, SHAPES),
    filled: flag(v.filled),
  });
}

function readOptions(value: unknown): Layer["options"] {
  if (!isFields(value)) return undefined;
  const levels = Array.isArray(value.levels) ? list(value.levels).flatMap((level) => number(level) ?? []).filter((level) => level > 0 && level < 100) : undefined;
  const options = defined({
    kind: text(value.kind),
    // What says the default says nothing.
    pool: value.pool === false ? false : undefined,
    phase: oneOf(value.phase, ["all", "fit", "forecast", "either"] as const),
    latest: flag(value.latest),
    knownOnly: value.knownOnly === true ? true : undefined,
    parameters: whole(value.parameters, 2, 8),
    levels: levels && [...new Set(levels)].sort((a, b) => a - b).slice(0, MAX_LEVELS),
  });
  return Object.keys(options).length > 0 ? options : undefined;
}

function readLayer(value: unknown): Layer[] {
  if (!isFields(value)) return [];
  const [source, table, mark] = [text(value.source), text(value.table), oneOf(value.mark, MARKS)];
  if (source === undefined || table === undefined || mark === undefined) return [];
  return [
    defined({
      id: text(value.id) ?? "",
      name: text(value.name),
      hidden: flag(value.hidden),
      source,
      type: text(value.type),
      table,
      derive: oneOf(value.derive, DERIVATIONS),
      against: text(value.against),
      againstType: text(value.againstType),
      options: readOptions(value.options),
      ticks: readScope(value.ticks),
      filters: list(value.filters).flatMap(readFilter),
      mark,
      x: text(value.x),
      x2: text(value.x2),
      y: text(value.y),
      y2: text(value.y2),
      color: text(value.color),
      shape: text(value.shape),
      lines: list(value.lines).filter((c): c is string => typeof c === "string"),
      stat: oneOf(value.stat, STATS),
      bins: whole(value.bins, 1, 500),
      style: readStyle(value.style),
    }),
  ];
}

function readAxis(value: unknown): Axis {
  const v = isFields(value) ? value : {};
  return defined({
    title: text(v.title),
    log: flag(v.log),
    min: number(v.min),
    max: number(v.max),
    byValue: flag(v.byValue),
    limit: whole(v.limit, 1, 1000),
  });
}

/** Wrapped panels, or a grid of columns and rows: never both. */
function readFacet(value: unknown): PlotDoc["facet"] {
  const v = isFields(value) ? value : {};
  const limit = whole(v.limit, 1, 100);
  const wrap = text(v.wrap);
  return defined(wrap === undefined ? { column: text(v.column), row: text(v.row), limit } : { wrap, limit });
}

function readPlotStyle(value: unknown): PlotStyle {
  const v = isFields(value) ? value : {};
  const colors = isFields(v.colors) ? Object.fromEntries(Object.entries(v.colors).flatMap(([name, c]) => (color(c) ? [[name, color(c)!]] : []))) : undefined;
  return defined({
    fontSize: number(v.fontSize, 6, 32) ?? PLOT_STYLE.fontSize,
    legend: flag(v.legend) ?? PLOT_STYLE.legend,
    grid: flag(v.grid) ?? PLOT_STYLE.grid,
    height: number(v.height, 60, 2000),
    colors,
  });
}

function readReference(value: unknown): Reference[] {
  if (!isFields(value)) return [];
  const label = text(value.label);
  if (value.axis === "diagonal") return [defined({ axis: "diagonal" as const, label })];
  const [axis, at] = [oneOf(value.axis, ["x", "y"] as const), number(value.at)];
  return axis && at !== undefined ? [defined({ axis, at, label })] : [];
}

function readSaved(value: unknown): SavedAs | undefined {
  if (!isFields(value)) return undefined;
  const [id, at] = [text(value.id), text(value.at)];
  return id && at ? { id, at } : undefined;
}

/** The plot in a panel's parameters or a file; null when there is none, or one of a later version. */
export function readPlot(value: unknown): PlotDoc | null {
  if (!isFields(value) || !Array.isArray(value.layers) || (value.version ?? 1) !== 1) return null;
  const taken = new Set<string>();
  const layers = list(value.layers, MAX_LAYERS).flatMap(readLayer).map((layer) => {
    let id = layer.id;
    for (let n = 2; id === "" || taken.has(id); n++) id = `${layer.id || "layer"}-${n}`;
    taken.add(id);
    return { ...layer, id };
  });
  return defined({
    version: 1 as const,
    view: text(value.view),
    saved: readSaved(value.saved),
    title: text(value.title) ?? "",
    layers,
    facet: readFacet(value.facet),
    x: readAxis(value.x),
    y: readAxis(value.y),
    freeX: flag(value.freeX) ?? false,
    freeY: flag(value.freeY) ?? false,
    references: list(value.references, MAX_REFERENCES).flatMap(readReference),
    style: readPlotStyle(value.style),
  });
}

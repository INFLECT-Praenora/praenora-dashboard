// What a layer draws: its table's rows, filtered, aggregated or binned, under short field names
// that are safe in a chart specification whatever the columns are called.
import { binsOf, type Bins } from "./bins";
import type { Axis, ColumnRef, Layer, PlotDoc, Stat } from "./doc";
import { columnWith, TICK, unitIn, unitRole, type Cell, type Column, type DataRow, type Table } from "./table";
import type { Role } from "./types/spec";

export interface PlotRow {
  /** The layer's number. */
  L: number;
  x?: Cell;
  x2?: Cell;
  y?: Cell;
  y2?: Cell;
  /** Color, shape, line. */
  c?: Cell;
  s?: Cell;
  g?: string;
  /** Panel: column, row, or one of a wrapped sequence. */
  fc?: string;
  fr?: string;
  fw?: string;
  /** The entity the mark stands for, and what it is (candidate, draw, series). */
  e?: string;
  k?: string;
  /** The tick of its message. */
  t?: number;
  /** The limits of its bin, as text. */
  b?: Cell;
  /** Set by the compiler: the middle of a widened bar or cell, the count of a stacked one, the order of categories and panels. */
  mx?: number;
  my?: number;
  n?: number;
  xo?: number;
  yo?: number;
  fco?: number;
  fro?: number;
  fwo?: number;
  /** p0, p1, ...: what else the tooltip shows (`LayerRows.tips`). */
  [tip: `p${number}`]: Cell | undefined;
}

/** The unit of the values that a panel shows on an axis. */
export interface PanelUnit {
  panel: Pick<PlotRow, "fc" | "fr" | "fw">;
  unit: string;
}

export interface LayerRows {
  rows: PlotRow[];
  notes: string[];
  x?: Column;
  y?: Column;
  color?: Column;
  shape?: Column;
  tips: Column[];
  units: { x: PanelUnit[]; y: PanelUnit[] };
}

export interface LayerInput {
  layer: Layer;
  table: Table;
}

interface Axes {
  x?: Axis["log"];
  y?: Axis["log"];
  freeX?: boolean;
}

/** The text of a category. */
export const NONE = "–";
/** Vega keeps panels as the fields of a plain object, in which this name is taken. */
const TAKEN = "__proto__";
export const categoryOf = (value: Cell | undefined) => (value === null || value === undefined ? NONE : value === TAKEN ? `${TAKEN}\u00a0` : String(value));

const TIP_ROLES: Role[] = ["candidate", "draw", "series", "variable", "parameter", "kind", "status", "score", "censoring"];
const TIP_COLUMNS = ["level", "phase", "lead_time", "members", "count", TICK];
const ENTITIES = ["candidate", "draw", "series"] as const;
const ROLE_NAMES: Partial<Record<Role, string>> = { issued: "issue time", shown: "value" };
export const DEFAULT_BINS = 20;

/** The column a reference names in this table. */
export function resolve(table: Table | undefined, ref: ColumnRef | undefined): Column | undefined {
  if (!ref || !table) return undefined;
  const name = ref.startsWith("@") ? columnWith(table, ref.slice(1) as Role) : ref;
  return table.columns.find((c) => c.name === name);
}

/** How a plot refers to a column: by its role, which other tables have too, or else by its name. */
export function refOf(table: Table, column: Column): ColumnRef {
  return column.role && columnWith(table, column.role) === column.name ? `@${column.role}` : column.name;
}

const several = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

const STAT: Record<Stat, (values: number[]) => number> = {
  mean: (v) => v.reduce((a, b) => a + b, 0) / v.length,
  median: (v) => {
    const s = [...v].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  },
  min: (v) => v.reduce((a, b) => Math.min(a, b)),
  max: (v) => v.reduce((a, b) => Math.max(a, b)),
  count: (v) => v.length,
  rms: (v) => Math.sqrt(v.reduce((a, b) => a + b * b, 0) / v.length),
  mae: (v) => v.reduce((a, b) => a + Math.abs(b), 0) / v.length,
};

const STAT_LABEL: Record<Stat, (label: string) => string> = {
  mean: (l) => `mean ${l}`,
  median: (l) => `median ${l}`,
  min: (l) => `lowest ${l}`,
  max: (l) => `highest ${l}`,
  count: () => "count",
  rms: (l) => `RMS of ${l}`,
  mae: (l) => `mean absolute ${l}`,
};

function matches({ layer, table }: LayerInput): (row: DataRow) => boolean {
  const tests = layer.filters.flatMap(({ column, in: only, notIn, min, max }) => {
    const name = resolve(table, column)?.name;
    if (name === undefined) return [];
    const [wanted, unwanted] = [only && new Set(only), new Set(notIn)];
    return [
      (row: DataRow) => {
        const value = row[name] ?? null;
        if (unwanted.has(value) || (wanted && !wanted.has(value))) return false;
        if (min !== undefined && !(typeof value === "number" && value >= min)) return false;
        return max === undefined || (typeof value === "number" && value <= max);
      },
    ];
  });
  return (row) => tests.every((test) => test(row));
}

/** The table with the rows that the layer's filters let through. */
export function filtered(layer: Layer, table: Table): Table {
  return layer.filters.length === 0 ? table : { ...table, rows: table.rows.filter(matches({ layer, table })) };
}

/** What a layer is drawn from: its columns, and the rows that have a place. */
interface Prepared extends LayerInput {
  notes: string[];
  rows: DataRow[];
  x?: Column;
  x2?: Column;
  y?: Column;
  y2?: Column;
  color?: Column;
  shape?: Column;
  lines: Column[];
  panels: { fc?: Column; fr?: Column; fw?: Column };
  stat?: Stat;
  /** What the statistic is taken of, and the axis on which it is shown. */
  measured?: Column;
  on: "x" | "y" | "c";
  /** The number it is binned by. */
  binned?: Column;
}

function prepare(input: LayerInput, facet: PlotDoc["facet"], axes: Axes): Prepared {
  const { layer, table } = input;
  const { mark } = layer;
  const notes: string[] = [];
  const missing = (ref: ColumnRef, what: string) => table.rows.length > 0 && !ref.startsWith("@") && notes.push(`There is no column ${ref} ${what}.`);
  const column = (ref: ColumnRef | undefined, what: string) => {
    const found = resolve(table, ref);
    if (ref && !found) missing(ref, `for ${what}`);
    return found;
  };
  const histogram = mark === "histogram";
  const place = (ref: ColumnRef | undefined, what: string) => {
    const found = column(ref, what);
    if (ref?.startsWith("@") && !found && mark !== "rule" && table.rows.length > 0) {
      const role = ref.slice(1) as Role;
      notes.push(`The table ${table.name} has no ${ROLE_NAMES[role] ?? role} for ${what}.`);
    }
    return found;
  };
  const stat = histogram ? "count" : mark === "band" ? undefined : layer.stat;
  const ends = !stat && mark !== "heatmap";
  const made: Prepared = {
    ...input, notes, rows: [], stat, on: "y",
    x: place(layer.x, "X"),
    y: histogram ? undefined : place(layer.y, "Y"),
    x2: ends ? column(layer.x2, "the X end") : undefined,
    y2: ends ? column(layer.y2, "the Y end") : undefined,
    color: column(layer.color, "the color"),
    shape: column(layer.shape, "the shape"),
    lines: layer.lines.flatMap((ref) => column(ref, "the lines") ?? []),
    panels: { fc: resolve(table, facet.column), fr: resolve(table, facet.row), fw: resolve(table, facet.wrap) },
  };
  for (const { column: ref } of layer.filters) if (!resolve(table, ref)) missing(ref, "to filter by");
  const { x, y, x2, y2, color } = made;
  if (table.rows.length === 0 || (!x && !y)) return made;
  if (mark === "band" && y && !y2) notes.push("A band needs a Y end: a second column to reach to.");
  const single = mark === "rule" || stat === "count";
  if ((!single && (!x || !y)) || (mark === "band" && !y2)) return made;

  // The axis a statistic is shown on: Y, unless Y holds categories (a horizontal plot) or nothing.
  if (stat) {
    made.on = mark === "heatmap" ? "c" : x?.type === "number" && !histogram && (y?.type === "category" || (!y && stat !== "count")) ? "x" : "y";
    made.measured = { x, y, c: color }[made.on];
    if (stat !== "count" && made.measured?.type !== "number") {
      notes.push(made.measured ? `${made.measured.name} holds no numbers to take the ${stat} of.` : `There is nothing to take the ${stat} of: choose a color.`);
      return made;
    }
  }
  const placed = stat ? [made.on === "x" ? undefined : x, made.on === "y" ? undefined : y] : [x, y];
  const needed = [...placed, x2, y2, stat === "count" ? undefined : made.measured].filter((c) => c?.type === "number");
  const positive = [axes.x ? [placed[0], x2] : [], axes.y ? [placed[1], y2] : []].flat().filter((c) => c?.type === "number");
  if (x?.type === "number" && made.on === "y" && (histogram || (stat && layer.bins !== undefined))) made.binned = x;

  let [unplaced, notPositive] = [0, 0];
  const keep = matches(input);
  made.rows = table.rows.filter((row) => {
    if (!keep(row)) return false;
    if (needed.some((c) => (row[c!.name] ?? null) === null)) {
      unplaced += 1;
      return false;
    }
    if (positive.some((c) => Number(row[c!.name]) <= 0)) {
      notPositive += 1;
      return false;
    }
    return true;
  });
  if (unplaced > 0) notes.push(`${several(unplaced, "record")} ${unplaced === 1 ? "has no value and is" : "have no value and are"} not drawn.`);
  if (notPositive > 0) notes.push(notShown(notPositive, "record"));
  return made;
}

const notShown = (n: number, what: string) => `${several(n, what)} ${n === 1 ? "is" : "are"} not above 0 and cannot be shown on a log axis.`;

const panelOf = ({ panels: { fc, fr, fw } }: Prepared, row: DataRow): PanelUnit["panel"] => ({
  ...(fc ? { fc: categoryOf(row[fc.name]) } : {}),
  ...(fr ? { fr: categoryOf(row[fr.name]) } : {}),
  ...(fw ? { fw: categoryOf(row[fw.name]) } : {}),
});

/** Bins that all layers share: of all panels or, when their X axes are free, of each. */
function commonBins(layers: Prepared[], axes: Axes): (panel: PanelUnit["panel"]) => Bins | undefined {
  const idOf = ({ fc, fr, fw }: PanelUnit["panel"]) => (axes.freeX ? JSON.stringify([fc, fr, fw]) : "");
  const binned = layers.filter((p) => p.binned);
  const values = new Map<string, number[]>();
  for (const p of binned) {
    for (const row of p.rows) {
      const id = idOf(panelOf(p, row));
      const list = values.get(id);
      if (list) list.push(Number(row[p.binned!.name]));
      else values.set(id, [Number(row[p.binned!.name])]);
    }
  }
  const chosen = binned.flatMap((p) => p.layer.bins ?? []);
  const count = Math.round(chosen.length > 0 ? Math.max(...chosen) : DEFAULT_BINS);
  const spare = binned.every((p) => p.layer.mark !== "histogram");
  const bins = new Map([...values].map(([id, list]) => [id, binsOf(list, count, axes.x, spare)]));
  return (panel) => bins.get(idOf(panel));
}

function unitsOf(p: Prepared, column: Column | undefined): PanelUnit[] {
  const kind = column && unitRole(column);
  const name = kind && columnWith(p.table, kind);
  if (name === undefined) return [];
  const found = new Map<string, PanelUnit>();
  for (const row of p.rows) {
    if ((row[name] ?? null) === null) continue;
    const at = { panel: panelOf(p, row), unit: String(row[name]) };
    const id = JSON.stringify(at);
    if (!found.has(id)) found.set(id, at);
  }
  return [...found.values()];
}

function draw(p: Prepared, binsIn: ReturnType<typeof commonBins>, axes: Axes): LayerRows {
  const { layer, table, notes, x, y, x2, y2, color, shape, lines, stat, measured, on } = p;
  const entity = ENTITIES.map((role) => ({ role, name: columnWith(table, role) })).find((e) => e.name !== undefined);
  const used = new Set([x, y, x2, y2, color].map((c) => c?.name));
  const mixed = unitIn(table, "unit") === undefined;
  const tips = table.columns.filter(
    (c) => !used.has(c.name) && ((c.role && (TIP_ROLES.includes(c.role) || (mixed && c.role === "unit"))) || TIP_COLUMNS.includes(c.name)),
  );
  const base = (row: DataRow): PlotRow => {
    const out: PlotRow = { L: 0, ...panelOf(p, row) };
    if (color && on !== "c") out.c = color.type === "number" ? (row[color.name] ?? null) : categoryOf(row[color.name]);
    if (shape) out.s = categoryOf(row[shape.name]);
    if (lines.length > 0) out.g = JSON.stringify(lines.map((c) => row[c.name] ?? null));
    if (entity && (row[entity.name!] ?? null) !== null) {
      out.e = String(row[entity.name!]);
      out.k = entity.role;
    }
    if (typeof row[TICK] === "number") out.t = row[TICK];
    return out;
  };
  const cell = (row: DataRow, c: Column) => (c.type === "number" ? row[c.name] : categoryOf(row[c.name]));

  if (!stat) {
    const drawn = p.rows.map((row) => {
      const out = base(row);
      if (x) out.x = cell(row, x);
      if (y) out.y = cell(row, y);
      if (x2) out.x2 = cell(row, x2);
      if (y2) out.y2 = cell(row, y2);
      tips.forEach((c, i) => (out[`p${i}`] = row[c.name] ?? null));
      return out;
    });
    return {
      rows: layer.mark === "rule" ? distinct(drawn) : drawn, notes, x, y, color, shape, tips,
      units: { x: unitsOf(p, x), y: unitsOf(p, y) },
    };
  }

  // Aggregate: rows that share everything but the measured value.
  const groups = new Map<string, { row: PlotRow; values: number[] }>();
  for (const row of p.rows) {
    const out = base(row);
    if (x && on !== "x") {
      const bins = p.binned && binsIn(out);
      const bin = bins?.of(Number(row[x.name]));
      out.x = bins ? bins.middle(bin!) : cell(row, x);
      if (bins) out.b = bins.text(bin!);
      if (bins && layer.mark === "histogram") [out.x, out.x2] = [bins.from(bin!), bins.to(bin!)];
    }
    if (y && on !== "y") out.y = cell(row, y);
    const id = JSON.stringify([out.x ?? null, out.y ?? null, out.c ?? null, out.s ?? null, out.g ?? null, out.fc ?? null, out.fr ?? null, out.fw ?? null]);
    const group = groups.get(id) ?? { row: out, values: [] };
    groups.set(id, group);
    // What differs within the group is no property of its mark.
    if (group.row.e !== out.e) delete group.row.e;
    if (group.row.t !== out.t) delete group.row.t;
    group.values.push(stat === "count" ? 1 : Number(row[measured!.name]));
  }
  let drawn = [...groups.values()].map(({ row, values }): PlotRow => ({ ...row, [on]: STAT[stat](values), p0: values.length }));
  if (on !== "c" && axes[on]) {
    const shown = drawn.filter((row) => Number(row[on]) > 0);
    if (shown.length < drawn.length) notes.push(notShown(drawn.length - shown.length, "value"));
    drawn = shown;
  }
  if (x?.type === "number" && on !== "x") drawn.sort((a, b) => Number(a.x) - Number(b.x));
  const label = STAT_LABEL[stat](measured?.label ?? measured?.name ?? "");
  // Errors are taken without their sign: which end of the values is good says nothing of them.
  const better = stat === "count" || stat === "rms" || stat === "mae" ? undefined : measured?.better;
  const result: Column = { name: label, label, type: "number", unitRole: stat === "count" || !measured ? undefined : unitRole(measured), ...(better ? { better } : {}) };
  const units = (c: Column | undefined, channel: "x" | "y") => (on === channel && stat === "count" ? [] : unitsOf(p, c));
  return {
    rows: layer.mark === "rule" ? distinct(drawn) : drawn, notes, shape,
    x: on === "x" ? result : x,
    y: on === "y" && (measured || stat === "count") ? result : y,
    color: on === "c" ? result : color,
    tips: [{ name: "records", type: "number" }],
    units: { x: units(x, "x"), y: units(y, "y") },
  };
}

/** The rows of several layers of one plot. */
export function drawLayers(layers: LayerInput[], facet: PlotDoc["facet"], axes: Axes): LayerRows[] {
  const prepared = layers.map((input) => prepare(input, facet, axes));
  const bins = commonBins(prepared, axes);
  return prepared.map((p) => draw(p, bins, axes));
}

export const layerRows = (layer: Layer, table: Table, facet: PlotDoc["facet"], axes: Axes): LayerRows => drawLayers([{ layer, table }], facet, axes)[0];

/** One rule for all the rows that put it at the same place. */
function distinct(rules: PlotRow[]): PlotRow[] {
  const found = new Map<string, PlotRow>();
  for (const { L, x, x2, y, y2, c, fc, fr, fw } of rules) {
    const rule = { L, x, x2, y, y2, c, fc, fr, fw };
    const id = JSON.stringify(rule);
    if (!found.has(id)) found.set(id, JSON.parse(id) as PlotRow);
  }
  return [...found.values()];
}

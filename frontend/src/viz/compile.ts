// Compiles a plot to a Vega-Lite specification and the rows it draws.
//
// All rows are in ONE dataset, each layer filtering its own (`L`): in Vega-Lite, a layer with data
// of its own is drawn whole in every panel. Fields have short, safe names (rows.ts); text of a run
// is only ever data, or a quoted string in the specification.
import type { TopLevelSpec } from "vega-lite";
import { byName, coloring, type Coloring, type ColorMemory } from "./colors";
import { SHAPES, type Layer, type PlotDoc } from "./doc";
import { SMALLEST } from "./fit";
import type { LayerTable } from "./layers";
import { categoryOf, drawLayers, NONE, resolve, type LayerRows, type PanelUnit, type PlotRow } from "./rows";
import { TICK, unitIn, unitRole, type Column, type Table } from "./table";
import type { Theme } from "./theme";
import { thin } from "./thin";
import { formatCell } from "./tooltip";

/** What a layer's marks say when pointed at: the label of each field. */
export type Tip = Array<{ field: keyof PlotRow; label: string }>;

/** How a layer was drawn, for the editor. */
export interface Look {
  /** Its color, unless a column colors it. */
  color?: string;
  /** Its categories that have colors of their own. */
  categories?: string[];
  opacity: number;
  /** The area of its markers. */
  size?: number;
  /** The width of its lines. */
  width?: number;
}

export interface Compiled {
  spec: TopLevelSpec;
  /** The dataset `rows`. */
  rows: PlotRow[];
  /** The color of each category, when they have colors of their own. */
  colors: Map<string, string>;
  /** By the layer's number; none for a layer that draws nothing. */
  looks: Array<Look | undefined>;
  /** The axes that show categories. */
  discrete: Record<"x" | "y", boolean>;
  notes: string[];
  tips: Tip[];
  empty: boolean;
  /** The room that the plot has, for `fitPanels`. */
  size: Size;
  /** How its panels are arranged, and the height chosen for them; `null` when there is only one. */
  panels: { columns: number; lines: number; height?: number } | null;
}

export interface Size {
  width: number;
  height: number;
}

export interface CompileOptions {
  colors?: ColorMemory;
  /** Writes the notes below the title: a picture is read without the dashboard. */
  caption?: boolean;
}

/** The most rows drawn, those of all panels together; what is beyond is thinned (thin.ts). */
export const ROW_LIMIT = 50_000;
export const PANELS = 12;
export const PER_SIDE = 6;
export const CATEGORIES = 60;
const MOST_PANELS = 100;
/** The highest drawing, in pixels: browsers have no canvas of any height. */
const HIGHEST = 8000;
/** The most bars beside each other at one place. */
const BESIDE = 24;
const DIMMED = 0.08;
/** Sizes unless chosen: the area of a marker, the width of a line and of a rule. */
const USUAL = { size: 45, line: 2, rule: 1.5 };
/** The thickest bar of a category, in pixels. */
const THICKEST = 26;
/** An axis of one value has no step to round by: Vega would write 20.000000. */
const NUMBER = "!test(/\\.\\d{6}$/, datum.label) ? datum.label : format(datum.value, abs(datum.value) < 1e-4 ? '~g' : ',~f')";
/** The ticks to each side of a bar that is the only one. */
const LONE = 3;
/** The tag of the row that carries the cursor's rule. */
const CURSOR = -1000;
const DASH = { solid: [], dashed: [5, 4], dotted: [1.5, 3] };
const PANEL_FIELDS = ["fc", "fr", "fw"] as const;
type PanelField = (typeof PANEL_FIELDS)[number];
type Channel = "x" | "y";
const CHANNELS = ["x", "y"] as const;
/** The categories of each panel channel, in their order. */
type Panels = Partial<Record<PanelField, string[]>>;
type Spec = Record<string, unknown>;

const sorted = (values: Iterable<string>) => [...values].sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : byName.compare(a, b)));
/** A text in an expression. JSON leaves two line ends as they are, which no expression may hold. */
const text = (value: unknown) => JSON.stringify(value).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
const panelKey = ({ fc, fr, fw }: PanelUnit["panel"]) => JSON.stringify([fc, fr, fw]);

interface Drawn extends LayerRows {
  layer: Layer;
  table: Table;
  index: number;
  /** Its name in the legend and in notes. */
  label: string;
  /** The fields with the values at a mark's middle, where the marks have a width. */
  middle: Partial<Record<Channel, keyof PlotRow>>;
}

/** The name of the table that a layer draws. */
export function tableLabel(layer: Layer): string {
  return layer.derive ? `${layer.table}: ${layer.derive}` : layer.table;
}

/** The name of a layer in legends and lists. */
export function layerLabel(layer: Layer): string {
  return layer.name || tableLabel(layer);
}

const nameOf = (column: Column) => column.label ?? column.name;

export function labelOf(column: Column, table: Table): string {
  const kind = unitRole(column);
  const unit = kind && unitIn(table, kind);
  return unit ? `${nameOf(column)} (${unit})` : nameOf(column);
}

/** The name of the intervals drawn: by their levels, which the ensemble decides. */
function drawnLabel(layer: Layer, { rows, tips }: LayerRows): string {
  const level = tips.findIndex((c) => c.name === "level");
  if (layer.name || layer.derive !== "intervals" || level < 0) return layerLabel(layer);
  const levels = [...new Set(rows.map((row) => Number(row[`p${level}`])))].sort((a, b) => a - b);
  if (levels.length === 0 || levels.length > 3) return "central intervals";
  return `${levels.map((l) => `${l}%`).join(", ").replace(/, ([^,]*)$/, " and $1")} interval${levels.length > 1 ? "s" : ""}`;
}

// ---------------------------------------------------------------------------------------------
// Panels

const PANEL_NOUNS = { fc: "columns of panels", fr: "rows of panels", fw: "panels" };

/** Keeps the panels with most rows, and says when some are left out. */
function choosePanels(drawn: Drawn[], plot: PlotDoc, notes: string[]): Panels {
  const shown: Panels = {};
  const refs = { fc: plot.facet.column, fr: plot.facet.row, fw: plot.facet.wrap };
  for (const field of PANEL_FIELDS) {
    const ref = refs[field];
    if (!ref) continue;
    const counts = new Map<string, number>();
    for (const { rows } of drawn) for (const row of rows) if (row[field] !== undefined) counts.set(row[field], (counts.get(row[field]) ?? 0) + 1);
    if (counts.size === 0) {
      if (drawn.some((d) => d.rows.length > 0) && !ref.startsWith("@")) notes.push(`No layer has the column ${ref} to make panels of.`);
      continue;
    }
    const wanted = plot.facet.limit ?? (field === "fw" ? PANELS : PER_SIDE);
    const limit = Math.max(1, Math.min(wanted, Math.floor(MOST_PANELS / (shown.fc?.length ?? 1))));
    const names = sorted(counts.keys());
    shown[field] = names;
    if (names.length <= limit) continue;
    const kept = new Set(names.toSorted((a, b) => counts.get(b)! - counts.get(a)!).slice(0, limit));
    shown[field] = names.filter((name) => kept.has(name));
    notes.push(`Shows ${limit} of ${names.length} ${PANEL_NOUNS[field]}: those with the most records.`);
    for (const d of drawn) d.rows = d.rows.filter((row) => row[field] === undefined || kept.has(row[field]));
  }
  for (const d of drawn) {
    for (const channel of CHANNELS) d.units[channel] = d.units[channel].filter(({ panel }) => PANEL_FIELDS.every((field) => panel[field] === undefined || !shown[field] || shown[field].includes(panel[field])));
  }
  return shown;
}

/** In how many panels a layer's rows are each drawn: in all those that differ by a column it has not. */
function repeats(d: Drawn, panels: Panels): number {
  const [row] = d.rows;
  return PANEL_FIELDS.reduce((n, field) => (row && panels[field] && row[field] === undefined ? n * panels[field].length : n), 1);
}

/** Rows of layers without the panels' columns belong to every panel. */
function inEveryPanel(rows: PlotRow[], panels: Panels): PlotRow[] {
  let all = rows;
  for (const field of PANEL_FIELDS) {
    const names = panels[field];
    if (names && all.some((row) => row[field] === undefined)) {
      all = all.flatMap((row) => (row[field] === undefined ? names.map((name) => ({ ...row, [field]: name })) : [row]));
    }
  }
  return all;
}

const list = (names: string[], before: string) => names.map((name) => `${before}${name}`).join(", ").replace(/, ([^,]*)$/, " and $1");

/** The unit of an axis's values, if it is one, and a note where values of different units meet. */
function unitOfAxis(channel: Channel, drawn: Drawn[], notes: string[]): string | undefined {
  const units = drawn.flatMap((d) => d.units[channel]);
  const all = new Set(units.map((u) => u.unit));
  if (all.size <= 1) return [...all][0];
  // Those of a layer without the panels' columns meet those of every panel.
  const meet = (a: PanelUnit["panel"], b: PanelUnit["panel"]) => PANEL_FIELDS.every((field) => a[field] === undefined || b[field] === undefined || a[field] === b[field]);
  const mixed = new Set(units.flatMap((a) => (units.some((b) => a.unit !== b.unit && meet(a.panel, b.panel)) ? [a.unit] : [])));
  if (mixed.size > 0) notes.push(`The ${channel.toUpperCase()} axis has values ${list([...mixed], "in ")}: they cannot be compared.`);
  return undefined;
}

/** Names panels by the units of their values where these differ, and by how many values a histogram counts. */
function labelPanels(drawn: Drawn[], panels: Panels): void {
  for (const field of PANEL_FIELDS) {
    const names = panels[field];
    if (!names) continue;
    const units = CHANNELS.flatMap((channel) => {
      const given = drawn.flatMap((d) => d.units[channel]).filter(({ panel }) => panel[field] !== undefined);
      if (new Set(given.map((u) => u.unit)).size <= 1) return [];
      const by = new Map<string, Set<string>>();
      for (const { panel, unit } of given) by.set(panel[field]!, (by.get(panel[field]!) ?? new Set()).add(unit));
      return [...by.values()].every((of) => of.size === 1) ? [by] : [];
    });
    const [only] = drawn;
    const counts = new Map<string, number>();
    if (drawn.length === 1 && only.layer.mark === "histogram" && field === "fw") {
      for (const row of only.rows) counts.set(row.fw!, (counts.get(row.fw!) ?? 0) + Number(row.y));
    }
    if (units.length === 0 && counts.size === 0) continue;
    const labels = new Map(names.map((name) => {
      const unit = units.flatMap((by) => [...(by.get(name) ?? [])]);
      return [name, `${name}${unit.length > 0 ? ` (${unit.join(", ")})` : ""}${counts.has(name) ? ` · n = ${counts.get(name)}` : ""}`];
    }));
    panels[field] = names.map((name) => labels.get(name)!);
    for (const { rows } of drawn) for (const row of rows) if (row[field] !== undefined) row[field] = labels.get(row[field]);
  }
}

// ---------------------------------------------------------------------------------------------
// Axes

const isBar = (d: Drawn) => d.layer.mark === "bar" || d.layer.mark === "histogram";
const isHeat = (d: Drawn) => d.layer.mark === "heatmap";
const horizontal = (d: Drawn) => d.y?.type === "category" && d.x?.type === "number";
/** The axis along which bars stand, and the one of their length. */
const placeOf = (d: Drawn): Channel => (horizontal(d) ? "y" : "x");
const lengthOf = (d: Drawn): Channel => (horizontal(d) ? "x" : "y");
/** Bars of counts are stacked by color; other bars stand side by side. A log axis has no 0 to stack from. */
const countsRows = (d: Drawn) => d.layer.mark === "histogram" || (d.layer.mark === "bar" && d.layer.stat === "count");
const stacks = (d: Drawn, plot: PlotDoc) => isBar(d) && countsRows(d) && !plot[lengthOf(d)].log;

interface Axis {
  discrete: boolean;
  /** The categories, in their order. */
  names?: string[];
  /** The order of the categories shown in each panel, when the panels have their own. */
  ranks?: Map<string, Map<string, number>>;
  title: string | null;
  /** Vega-Lite's properties of the axis. */
  marks: Spec;
}

const BETTER = { lower: "lower is better", higher: "higher is better" };

/** The categories of each panel in the order of their mean values on the other axis. */
function ranking(using: Drawn[], channel: Channel): Map<string, string[]> {
  const other = channel === "x" ? "y" : "x";
  const lowerIsBetter = using.some((d) => d[other]?.better === "lower" || d.layer.stat === "rms" || d.layer.stat === "mae");
  const panels = new Map<string, Map<string, [number, number]>>();
  const inPanels = using.some((d) => d.rows.some((row) => PANEL_FIELDS.some((field) => row[field] !== undefined)));
  for (const { rows } of using) {
    for (const row of rows) {
      if (inPanels && PANEL_FIELDS.every((field) => row[field] === undefined)) continue;
      const id = panelKey(row);
      const sums = panels.get(id) ?? new Map<string, [number, number]>();
      panels.set(id, sums);
      const [sum, n] = sums.get(String(row[channel])) ?? [0, 0];
      const value = row[other];
      sums.set(String(row[channel]), typeof value === "number" ? [sum + value, n + 1] : [sum, n]);
    }
  }
  return new Map([...panels].map(([id, sums]) => {
    const mean = (name: string) => {
      const [sum, n] = sums.get(name)!;
      return n === 0 ? Infinity : (sum / n) * (lowerIsBetter ? 1 : -1);
    };
    return [id, sorted(sums.keys()).sort((a, b) => mean(a) - mean(b))];
  }));
}

/** The scale, order and title of X or Y, over all layers; drops the categories beyond the limit. */
function axisOf(channel: Channel, drawn: Drawn[], plot: PlotDoc, notes: string[]): Axis {
  const using = drawn.filter((d) => d[channel] && d.rows.length > 0);
  const settings = plot[channel];
  const first = using[0]?.[channel];
  const discrete = using.some((d) => d[channel]!.type === "category");
  const unit = discrete ? undefined : unitOfAxis(channel, using, notes);
  const better = first?.better && BETTER[first.better];
  const said = first ? `${nameOf(first)}${unit ? ` (${unit})` : ""}${better ? ` (${better})` : ""}` : "";
  const title = (settings.title ?? said) || null;
  // There is no tick 2.5.
  if (!discrete) return { discrete, title, marks: using.every((d) => d[channel]!.name === TICK) ? { tickMinStep: 1, format: "d" } : { labelExpr: NUMBER } };

  const counts = new Map<string, number>();
  for (const { rows } of using) {
    for (const row of rows) {
      const name = (row[channel] = categoryOf(row[channel]));
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const limit = settings.limit ?? CATEGORIES;
  const marks = (names: string[]) => (channel === "x" && names.every((name) => name.length <= 4) ? { labelAngle: 0 } : {});
  const drop = (kept: (row: PlotRow) => boolean) => using.forEach((d) => (d.rows = d.rows.filter(kept)));
  const ranked = settings.byValue ? ranking(using, channel) : new Map<string, string[]>();
  if (settings.byValue && (channel === "x" ? plot.freeX : plot.freeY)) {
    const most = Math.max(...[...ranked.values()].map((names) => names.length));
    if (most > limit) notes.push(`Shows the first ${limit} of ${most} values of ${nameOf(first!)} in each panel, by value.`);
    const ranks = new Map([...ranked].map(([id, names]) => [id, new Map(names.slice(0, limit).map((name, i) => [name, i]))]));
    drop((row) => ranks.get(panelKey(row))?.has(String(row[channel])) ?? true);
    const names = sorted(new Set([...ranks.values()].flatMap((of) => [...of.keys()])));
    return { discrete, names, ranks, title, marks: marks(names) };
  }
  let names = sorted(counts.keys());
  if (settings.byValue) {
    const places = new Map<string, number[]>();
    for (const order of ranked.values()) order.forEach((name, i) => places.set(name, [...(places.get(name) ?? []), i]));
    const mean = (name: string) => (places.has(name) ? places.get(name)!.reduce((a, b) => a + b, 0) / places.get(name)!.length : Infinity);
    names = names.toSorted((a, b) => mean(a) - mean(b));
  }
  const how = !settings.byValue ? "those with the most records" : ranked.size > 1 ? "the first by their mean rank over the panels" : "the first by value";
  if (names.length > limit) {
    const kept = new Set(settings.byValue ? names.slice(0, limit) : names.toSorted((a, b) => counts.get(b)! - counts.get(a)!).slice(0, limit));
    notes.push(`Shows ${limit} of ${names.length} values of ${nameOf(first!)}: ${how}.`);
    names = names.filter((name) => kept.has(name));
    drop((row) => kept.has(String(row[channel])));
  }
  return { discrete, names, title, marks: marks(names) };
}

/** Puts the categories of an axis that each panel has for itself in order, and drops those a panel does not show. */
function order(channel: Channel, axis: Axis, rows: PlotRow[]): PlotRow[] {
  const all = new Map(axis.names!.map((name, i) => [name, i]));
  return rows.filter((row) => {
    if (row[channel] === undefined) return true;
    const place = (axis.ranks?.get(panelKey(row)) ?? all).get(String(row[channel]));
    row[`${channel}o`] = place;
    return place !== undefined;
  });
}

// ---------------------------------------------------------------------------------------------
// Bars and cells: their ends, computed here, since they depend on each other

/** Bars that are not stacked start at 0 or, on a log axis, at the power of ten below them all. */
function ground(d: Drawn, plot: PlotDoc): void {
  const value = lengthOf(d);
  const lowest = () => d.rows.reduce((low, row) => Math.min(low, Number(row[value])), Infinity);
  const from = plot[value].log ? 10 ** Math.floor(Math.log10(lowest()) - 1e-9) : 0;
  for (const row of d.rows) row[`${value}2`] = from;
}

/** Stacks bars in the order of their colors, from 0. */
function stack(d: Drawn, names: string[]): void {
  const [place, value] = [placeOf(d), lengthOf(d)];
  const places = new Map(names.map((name, i) => [name, i]));
  const placeIn = (row: PlotRow) => places.get(String(row.c)) ?? 0;
  const reached = new Map<string, number>();
  d.rows.sort((a, b) => placeIn(a) - placeIn(b));
  for (const row of d.rows) {
    const id = `${row[place]}\u0000${panelKey(row)}`;
    const from = reached.get(id) ?? 0;
    // The stacked end is no count: keep the bar's own.
    row.n = Number(row[value]);
    reached.set(id, from + row.n);
    row[`${value}2`] = from;
    row[value] = from + row.n;
  }
}

/**
 * Gives bars and cells at numbers their ends: bars most of the way to their neighbors, cells all of
 * it. Bars of several colors (`beside`) share the width of one.
 */
function widen(d: Drawn, place: Channel, share: number, beside: string[], log = false): void {
  const end = `${place}2` as const;
  const middle = `m${place}` as const;
  const [to, back] = log ? [Math.log10, (v: number) => 10 ** v] : [(v: number) => v, (v: number) => v];
  const given = d.rows.some((row) => row[end] !== undefined);
  if (given && d.rows[0].b === undefined) for (const row of d.rows) row.b = `${formatCell(row[place])} to ${formatCell(row[end])}`;
  d.middle[place] = given ? "b" : middle;
  const at = given ? [] : [...new Set(d.rows.map((row) => to(Number(row[place]))))].sort((a, b) => a - b);
  let gap = Infinity;
  for (let i = 1; i < at.length; i++) gap = Math.min(gap, at[i] - at[i - 1]);
  const half = ((Number.isFinite(gap) ? gap : log ? 0.3 : 1) * share) / 2;
  const places = new Map(beside.map((name, i) => [name, i]));
  for (const row of d.rows) {
    const value = to(Number(row[place]));
    let [low, high] = given ? [value, to(Number(row[end]))] : [value - half, value + half];
    if (!given) row[middle] = Number(row[place]);
    if (beside.length > 1) {
      const width = (high - low) / beside.length;
      low += width * (places.get(String(row.c)) ?? 0);
      high = low + width;
    }
    [row[place], row[end]] = [back(low), back(high)];
  }
}

/** The colors that bars at one place stand beside each other by. */
function besideOf(bars: Drawn[], plot: PlotDoc): string[] {
  const using = bars.filter((d) => d.color?.type === "category" && !stacks(d, plot));
  const names = new Set(using.flatMap((d) => [...new Set(d.rows.map((row) => String(row.c)))]));
  return names.size <= BESIDE ? sorted(names) : [];
}

function shape(d: Drawn, axes: Record<Channel, Axis>, plot: PlotDoc, colors: Coloring, beside: string[], notes: string[]): void {
  const covered = (fields: Array<keyof PlotRow>, what: string) => {
    const places = new Set(d.rows.map((row) => `${fields.map((field) => row[field]).join("\u0000")}\u0000${panelKey(row)}`));
    if (places.size < d.rows.length) notes.push(`Several records share a ${what} of ${d.label}: choose a statistic, or fewer ticks.`);
  };
  if (isHeat(d)) {
    covered(["x", "y"], "cell");
    for (const channel of CHANNELS) if (!axes[channel].discrete) widen(d, channel, 1, [], plot[channel].log);
  } else if (isBar(d)) {
    const place = placeOf(d);
    if (stacks(d, plot)) stack(d, colors.domain);
    else {
      ground(d, plot);
      covered([place, `${place}2`, ...(beside.length > 0 ? ["c" as const] : [])], "bar");
    }
    if (!axes[place].discrete) widen(d, place, 0.8, stacks(d, plot) ? [] : beside, plot[place].log);
  }
}

/** The ends of the diagonal in each panel, and the references' rows. */
function referenceRows(plot: PlotDoc, drawn: Drawn[], axes: Record<Channel, Axis>): PlotRow[] {
  const rows: PlotRow[] = [];
  plot.references.forEach((reference, i) => {
    const L = -1 - i;
    if (reference.axis !== "diagonal") {
      if (!axes[reference.axis].discrete && !(plot[reference.axis].log && reference.at <= 0)) rows.push({ L, [reference.axis]: reference.at });
      return;
    }
    if (axes.x.discrete || axes.y.discrete) return;
    const ends = new Map<string, { row: PlotRow; low: number; high: number }>();
    for (const { rows: all } of drawn) {
      for (const row of all) {
        const id = panelKey(row);
        const known = ends.get(id) ?? { row, low: Infinity, high: -Infinity };
        ends.set(id, known);
        for (const v of [row.x, row.y]) if (typeof v === "number") [known.low, known.high] = [Math.min(known.low, v), Math.max(known.high, v)];
      }
    }
    const [low, high] = [Math.max(plot.x.min ?? -Infinity, plot.y.min ?? -Infinity), Math.min(plot.x.max ?? Infinity, plot.y.max ?? Infinity)];
    for (const end of ends.values()) {
      const { fc, fr, fw } = end.row;
      for (const at of [Number.isFinite(low) ? low : end.low, Number.isFinite(high) ? high : end.high]) rows.push({ L, x: at, y: at, fc, fr, fw });
    }
  });
  return rows;
}

function scaleOf(channel: Channel, axis: Axis, plot: PlotDoc, drawn: Drawn[]): Spec {
  const free = channel === "x" ? plot.freeX : plot.freeY;
  if (axis.discrete) return free ? {} : { domain: axis.names };
  const { log, min, max } = plot[channel];
  const usable = min === undefined || max === undefined || min < max;
  const placed = drawn.filter((d) => (isBar(d) && placeOf(d) === channel) || isHeat(d));
  const scale: Spec = log ? { type: "log" } : { zero: drawn.some((d) => isBar(d) && lengthOf(d) === channel) };
  if (usable && min !== undefined && !(log && min <= 0)) scale.domainMin = min;
  if (usable && max !== undefined && !(log && max <= 0)) scale.domainMax = max;
  // Bars around ticks reach past the first and the last: no room beyond them, but for a lone bar.
  const places = new Set(placed.flatMap((d) => d.rows.flatMap((row) => row[`m${channel}`] ?? [])));
  if (places.size === 1 && !log && min === undefined && max === undefined) {
    const [at] = places;
    const beyond = (v: unknown) => typeof v === "number" && Math.abs(v - at) > 0.5;
    const others = drawn.some((d) => d.rows.some((row) => beyond(row[channel]) || beyond(row[`${channel}2`])));
    const lines = plot.references.some((r) => r.axis === channel && beyond(r.at));
    if (!others && !lines) scale.domain = [at - LONE, at + LONE];
  }
  if (placed.length > 0) scale.padding = 0;
  scale.nice = !("domainMin" in scale || "domainMax" in scale || places.size > 0);
  return scale;
}

// ---------------------------------------------------------------------------------------------
// Marks

/** How opaque marks are unless chosen: the more overlap, the less. */
function opacityOf(d: Drawn, drawn: Drawn[]): number {
  const { style, mark } = d.layer;
  if (style.opacity !== undefined) return style.opacity;
  if (mark === "band") return 0.25;
  if (mark === "line") {
    const lines = new Set(d.rows.map((row) => `${row.g} ${row.c} ${panelKey(row)}`)).size;
    const panels = new Set(d.rows.map(panelKey)).size;
    return lines <= 12 * panels ? 1 : lines <= 100 * panels ? 0.45 : 0.25;
  }
  if (mark === "point") return d.rows.length > 2000 ? 0.4 : 0.8;
  return isBar(d) && drawn.filter(isBar).length > 1 ? 0.5 : 1;
}

/** About how many pixels wide the cells of a heatmap are. */
function cellWidth(d: Drawn, axis: Axis, panel: Size): number {
  if (axis.names) return panel.width / Math.max(1, axis.names.length);
  let [low, high] = [Infinity, -Infinity];
  for (const { x, x2 } of d.rows) [low, high] = [Math.min(low, Number(x)), Math.max(high, Number(x2))];
  return (panel.width * (Number(d.rows[0].x2) - Number(d.rows[0].x))) / (high - low);
}

function markOf(d: Drawn, theme: Theme, clip: boolean, cell: number): Spec {
  const { mark, style } = d.layer;
  const strokeDash = DASH[style.dash ?? "solid"];
  switch (mark) {
    case "line":
      return { type: "line", strokeWidth: style.width ?? USUAL.line, strokeDash, strokeJoin: "round", clip };
    case "rule":
      return { type: "rule", strokeWidth: style.width ?? USUAL.rule, strokeDash, clip };
    case "point": {
      const filled = style.filled ?? true;
      const ring = filled && d.rows.length <= 500 ? { stroke: theme.surface, strokeWidth: 0.75 } : {};
      return { type: "point", filled, size: style.size ?? USUAL.size, strokeWidth: style.width ?? 1.5, shape: style.shape ?? "circle", ...ring, clip };
    }
    case "band":
      return { type: "area", line: false, clip };
    case "heatmap":
      // A border would cover cells of a few pixels.
      return { type: "rect", ...(cell > 5 ? { stroke: theme.surface, strokeWidth: 0.5 } : {}), clip };
    default:
      return { type: "bar", orient: horizontal(d) ? "horizontal" : "vertical", stroke: theme.surface, strokeWidth: style.width ?? 0.5, clip };
  }
}

interface Frame {
  plot: PlotDoc;
  theme: Theme;
  axes: Record<Channel, Axis>;
  scales: Record<Channel, Spec>;
  colors: Coloring;
  drawn: Drawn[];
  beside: string[];
  /** The categories shapes stand for; null when nothing has a shape by a column. */
  shapes: string[] | null;
  /** The size of a panel, and the width of the plot. */
  panel: Size;
  width: number;
}

function layerSpec(d: Drawn, frame: Frame): Spec {
  const { plot, theme, axes, scales, colors, drawn, beside, shapes, panel } = frame;
  const { layer } = d;
  const encoding: Spec = {};
  const free = { x: plot.freeX, y: plot.freeY };
  for (const channel of CHANNELS) {
    if (!d[channel]) continue;
    const { discrete, title, marks } = axes[channel];
    const sort = !discrete ? {} : { sort: free[channel] ? { field: `${channel}o`, op: "min" } : null };
    encoding[channel] = { field: channel, type: discrete ? "nominal" : "quantitative", title, scale: scales[channel], axis: marks, stack: null, ...sort };
    const end = `${channel}2` as const;
    if (d.rows.some((row) => row[end] !== undefined) && !discrete) encoding[end] = { field: end };
  }
  const by = colors.of.get(d.index)!;
  if (by.by === "category") encoding.color = { field: "c", type: "nominal", ...categoryScale(frame) };
  else if (by.by === "layer") {
    encoding.color = by.entry === undefined ? { value: by.color } : { datum: by.entry, type: "nominal", ...categoryScale(frame) };
  } else {
    const channel = rampChannel(d);
    // A missing number has no place on the ramp: it would be drawn as the lowest.
    encoding[channel] = { condition: { test: "datum.c === null", value: theme.muted }, field: "c", type: "quantitative", ...rampScale(channel, frame) };
  }
  if (d.shape && shapes && layer.mark === "point") {
    const scale = { domain: shapes, range: shapes.map((_, i) => SHAPES[i]) };
    encoding.shape = { field: "s", type: "nominal", title: nameOf(d.shape), scale, legend: shapes.length > 1 ? OPAQUE : null };
  }
  if (d.rows.some((row) => row.g !== undefined)) encoding.detail = { field: "g", type: "nominal" };
  const place = placeOf(d);
  let thickness: Spec = {};
  if (isBar(d) && axes[place].discrete) {
    const names = d.color?.type === "category" && !stacks(d, plot) ? beside : [];
    if (names.length > 0) encoding[`${place}Offset`] = { field: "c", type: "nominal", scale: { domain: names } };
    const step = (place === "x" ? panel.width : panel.height) / Math.max(1, axes[place].names!.length) / Math.max(1, names.length);
    if (step * 0.8 > THICKEST) thickness = { size: THICKEST };
  }
  const alike = "highlight !== null && isValid(datum.k) && datum.k === highlightKind";
  encoding.opacity = {
    condition: [
      { test: `${alike} && datum.e === highlight`, value: 1 },
      { test: alike, value: DIMMED },
    ],
    value: opacityOf(d, drawn),
  };
  const clip = CHANNELS.some((c) => "domainMin" in scales[c] || "domainMax" in scales[c]);
  const mark = markOf(d, theme, clip, isHeat(d) ? cellWidth(d, axes.x, panel) : 0);
  return { transform: [{ filter: `datum.L === ${d.index}` }], mark: { ...mark, ...thickness }, encoding };
}

const OPAQUE = { symbolOpacity: 1, gradientOpacity: 1 };

/** How many entries of the legend fit beside each other. */
function legendColumns({ domain }: Coloring, plot: PlotDoc, width: number): number {
  const { fontSize } = plot.style;
  const longest = domain.reduce((most, name) => Math.max(most, name.length), 1);
  const entry = Math.min(200, longest * fontSize * 0.6) + 3 * fontSize;
  return Math.max(1, Math.min(domain.length, Math.floor((width - 5 * fontSize) / entry)));
}

/**
 * The scale and legend of the colors of categories and of single layers: one for all layers and
 * panels. The symbol of what is only drawn by lines is a stroke.
 */
function categoryScale({ colors, plot, drawn, width }: Frame): Spec {
  const strokes = new Set(["line", "rule"]);
  const lines = colors.domain.filter((name) => {
    const using = drawn.filter((d) => {
      const by = colors.of.get(d.index)!;
      return by.by === "category" ? by.names.includes(name) : by.by === "layer" && by.entry === name;
    });
    return using.length > 0 && using.every((d) => strokes.has(d.layer.mark));
  });
  const legend = {
    symbolType: { expr: `indexof(${text(lines)}, datum.value) >= 0 ? 'stroke' : 'circle'` },
    symbolFillColor: { expr: "scale('color', datum.value)" },
    symbolStrokeColor: { expr: "scale('color', datum.value)" },
    symbolStrokeWidth: 2,
    columns: legendColumns(colors, plot, width),
    ...OPAQUE,
  };
  return { title: colors.title, scale: { domain: colors.domain, range: colors.range }, legend: colors.domain.length > 1 ? legend : null };
}

/** Numbers color by a channel of their own, so that they share no scale with categories. */
const rampChannel = (d: Drawn) => (["line", "rule"].includes(d.layer.mark) || d.layer.style.filled === false ? "stroke" : "fill");

/**
 * The ramp of all the layers that color this channel by numbers. Its range covers those of the
 * other channel that show the same column: Vega-Lite then makes one legend of the two.
 */
function rampScale(channel: "fill" | "stroke", { colors, drawn, theme }: Frame): Spec {
  const numeric = drawn.filter((d) => colors.of.get(d.index)?.by === "number");
  const using = numeric.filter((d) => rampChannel(d) === channel);
  const names = new Set(using.map((d) => d.color!.name));
  const alike = numeric.filter((d) => names.has(d.color!.name));
  let [low, high] = [Infinity, -Infinity];
  for (const d of alike) {
    for (const { c } of d.rows) if (typeof c === "number") [low, high] = [Math.min(low, c), Math.max(high, c)];
  }
  if (low > high) [low, high] = [0, 1];
  const ramp = alike.map((d) => d.layer.style.ramp).find((name) => name !== undefined) ?? "blue";
  const title = (d: Drawn) => `${labelOf(d.color!, d.table)}${d.color!.better ? ` (${BETTER[d.color!.better]})` : ""}`;
  return {
    title: [...new Set(using.map(title))].join(", "),
    scale: { domain: [low, low === high ? low + 1 : high], range: theme.ramps[ramp], interpolate: "lab" },
    legend: { gradientLength: 140, gradientThickness: 8, ...OPAQUE },
  };
}

/** The categories told apart by shape; what a missing field stands for comes first, as the dot. */
function shapesOf(drawn: Drawn[], notes: string[]): string[] | null {
  const using = drawn.filter((d) => d.shape && d.layer.mark === "point");
  if (using.length === 0) return null;
  const usual = new Set(using.map((d) => String(d.shape!.default)));
  const names = new Set(using.flatMap((d) => [...new Set(d.rows.map((row) => String(row.s)))]));
  if (names.size > SHAPES.length) {
    notes.push(`${nameOf(using[0].shape!)} has ${names.size} values, more than there are shapes to tell apart: all have one shape.`);
    return null;
  }
  return sorted(names).sort((a, b) => Number(usual.has(b)) - Number(usual.has(a)));
}

function referenceSpecs(plot: PlotDoc, scales: Record<Channel, Spec>, theme: Theme, present: Set<number>): Spec[] {
  return plot.references.flatMap((reference, i): Spec[] => {
    const L = -1 - i;
    if (!present.has(L)) return [];
    const transform = [{ filter: `datum.L === ${L}` }];
    const look = { color: theme.muted, strokeDash: DASH.dashed, strokeWidth: 1 };
    const at = (channel: Channel) => ({ [channel]: { field: channel, type: "quantitative", scale: scales[channel] } });
    if (reference.axis === "diagonal") return [{ transform, mark: { type: "line", ...look }, encoding: { ...at("x"), ...at("y") } }];
    const rule = { transform, mark: { type: "rule", ...look }, encoding: at(reference.axis) };
    if (!reference.label) return [rule];
    const place = reference.axis === "y" ? { x: 4, align: "left", baseline: "bottom", dy: -3 } : { y: 4, align: "left", baseline: "top", dx: 4 };
    return [rule, { transform, mark: { type: "text", text: reference.label, color: theme.muted, fontSize: plot.style.fontSize, ...place }, encoding: at(reference.axis) }];
  });
}

/** The cursor's rule, where the axis has its tick: beyond it, the rule would stretch the plot. */
function cursorSpec(theme: Theme): Spec {
  const shown = "cursorTick !== null && inrange(cursorTick, domain('x'))";
  return {
    transform: [{ filter: `datum.L === ${CURSOR}` }],
    mark: { type: "rule", color: theme.muted, strokeWidth: 1, clip: true },
    encoding: {
      x: { value: { expr: `${shown} ? scale('x', cursorTick) : 0` } },
      y: { value: 0 },
      y2: { value: "height" },
      opacity: { value: { expr: `${shown} ? 0.8 : 0` } },
    },
  };
}

function configOf(plot: PlotDoc, theme: Theme, several: boolean): Spec {
  const { fontSize, grid, legend } = plot.style;
  const label = { labelFontSize: fontSize, labelColor: theme.muted };
  const title = { titleFontSize: fontSize, titleColor: theme.muted, titleFontWeight: "normal" };
  return {
    background: theme.name === "light" ? theme.surface : "transparent",
    font: "system-ui, sans-serif",
    axis: { ...label, ...title, grid, gridColor: theme.grid, domainColor: theme.axis, tickColor: theme.axis, labelOverlap: true, labelLimit: 160 },
    // A longer title would be drawn over that of the next panel, or beyond the edge.
    axisY: { titleLimit: { expr: `${several ? "child_height" : "height"} + 24` } },
    axisDiscrete: { grid: false },
    // Rows without a place are left out, and said to be, in rows.ts: Vega-Lite would drop marks without a word.
    mark: { invalid: "show" },
    header: { ...label, ...title, labelColor: theme.ink, labelLimit: 240, labelPadding: 4 },
    legend: { ...label, ...title, orient: "top", labelColor: theme.ink, labelLimit: 200, symbolBaseFillColor: theme.muted, symbolBaseStrokeColor: theme.muted, disable: !legend },
    title: { fontSize: fontSize + 2, color: theme.ink, fontWeight: 600, anchor: "start", offset: 8, subtitleFontSize: fontSize - 1, subtitleColor: theme.muted },
    view: { stroke: null },
  };
}

/** How panels are arranged, and about how large they can be, given room for `size` in all, of which `above` lines of text are taken. */
function panelSize(panels: Panels, plot: PlotDoc, size: Size, above: number): Size & { columns: number; lines: number; holes: boolean } {
  const text = plot.style.fontSize;
  const [left, bottom] = [text * 5, text * 3.6];
  const top = above * text;
  const fit = (columns: number, lines: number) => {
    const gapX = plot.freeY ? left * 0.8 : 14;
    const holes = lines > 1 && (panels.fw?.length ?? 0) % columns > 0;
    const gapY = text * 2.4 + (plot.freeX || holes ? bottom * 0.6 : 0);
    return {
      holes,
      width: (size.width - left - 24 - (panels.fr ? text * 2 : 0) - (columns - 1) * gapX) / columns,
      height: (size.height - top - bottom - lines * gapY) / lines,
    };
  };
  let columns = panels.fc?.length ?? 1;
  let lines = panels.fr?.length ?? 1;
  if (panels.fw) {
    // The number of columns whose panels are nearest to 3:2, with few holes in the last line.
    const count = panels.fw.length;
    let best = Infinity;
    for (let n = 1; n <= count; n++) {
      const { width, height } = fit(n, Math.ceil(count / n));
      const shape = Math.abs(Math.log(Math.max(width, 1) / Math.max(height, 1) / 1.5)) + 1 - count / (n * Math.ceil(count / n));
      if (shape < best) [best, columns, lines] = [shape, n, Math.ceil(count / n)];
    }
  }
  const { width, height, holes } = fit(columns, lines);
  return {
    width: Math.max(SMALLEST.width, Math.floor(width)),
    height: Math.min(plot.style.height ?? Math.max(SMALLEST.height, Math.floor(height)), Math.floor(HIGHEST / lines)),
    columns,
    lines,
    holes,
  };
}

function headerOf(drawn: Drawn[], ref: string | undefined): Spec {
  const column = drawn.map((d) => resolve(d.table, ref)).find((c) => c !== undefined);
  // A number says nothing without its name.
  const named = column && (column.type === "number" || column.role === "draw" || column.role === "quantile");
  return named ? { title: null, labelExpr: `${text(`${nameOf(column)} `)} + datum.label` } : { title: null };
}

function tipOf(d: Drawn, plot: PlotDoc): Tip {
  const tip: Tip = [];
  const add = (field: keyof PlotRow, column: Column | undefined) => column && tip.push({ field, label: labelOf(column, d.table) });
  if (plot.facet.wrap) add("fw", resolve(d.table, plot.facet.wrap));
  if (plot.facet.column) add("fc", resolve(d.table, plot.facet.column));
  if (plot.facet.row) add("fr", resolve(d.table, plot.facet.row));
  add("c", d.color);
  for (const channel of CHANNELS) {
    const binned = channel === "x" && d.rows[0].b !== undefined ? "b" : channel;
    const counted = stacks(d, plot) && channel === lengthOf(d) ? "n" : binned;
    add(d.middle[channel] ?? counted, d[channel]);
  }
  if (d.layer.mark === "band" && d.y) tip.push({ field: "y2", label: "to" });
  add("s", d.shape);
  const shown = new Set([plot.facet.wrap, plot.facet.column, plot.facet.row].map((ref) => resolve(d.table, ref)?.name));
  d.tips.forEach((column, i) => {
    if (!shown.has(column.name) && column.name !== d.shape?.name) add(`p${i}`, column);
  });
  return tip;
}

/** The ticks of the messages that each layer draws, in words. */
export function ticksText(plot: PlotDoc, tables: LayerTable[]): string {
  const say = (ticks: number[]) => {
    const all = [...new Set(ticks)].sort((a, b) => a - b);
    const [first, last] = [all[0], all[all.length - 1]];
    if (all.length === 1) return `tick ${first}`;
    return last - first + 1 === all.length ? `ticks ${first}–${last}` : `${all.length} of the ticks ${first}–${last}`;
  };
  const layers = new Map<string, string[]>();
  plot.layers.forEach((layer, i) => {
    const { ticks = [], againstTicks = [] } = tables[i] ?? {};
    if (layer.hidden || ticks.length === 0) return;
    const said = say(ticks) + (againstTicks.length > 0 ? ` with observations of ${say(againstTicks)}` : "");
    layers.set(said, [...new Set([...(layers.get(said) ?? []), layerLabel(layer)])]);
  });
  if (layers.size === 1) return [...layers.keys()][0];
  return [...layers].map(([said, names]) => `${said} (${names.join(", ")})`).join(", ");
}

/** Lines of about the plot's width. */
function wrapped(notes: string[], width: number, fontSize: number): string[] {
  const most = Math.max(20, Math.floor(width / (fontSize * 0.55)));
  return notes.flatMap((note) => {
    const lines = [""];
    for (const word of note.split(" ")) {
      const last = lines[lines.length - 1];
      if (last !== "" && last.length + word.length + 1 > most) lines.push(word);
      else lines[lines.length - 1] = last === "" ? word : `${last} ${word}`;
    }
    return lines;
  });
}

export function compilePlot(plot: PlotDoc, tables: LayerTable[], theme: Theme, size: Size, options: CompileOptions = {}): Compiled {
  const notes: string[] = [];
  const visible = plot.layers.flatMap((layer, index) => (layer.hidden || !tables[index] ? [] : [{ layer, index, table: tables[index].table }]));
  const made = drawLayers(visible, plot.facet, { x: plot.x.log, y: plot.y.log, freeX: plot.freeX });
  const all = visible.map((input, i): Drawn => ({ ...made[i], ...input, label: drawnLabel(input.layer, made[i]), middle: {} }));
  const about = (d: Drawn) => (plot.layers.length > 1 ? `${layerLabel(d.layer)}: ` : "");
  for (const d of all) notes.push(...tables[d.index].notes, ...d.notes.map((note) => about(d) + note));

  const panels = choosePanels(all, plot, notes);
  const axes = { x: axisOf("x", all, plot, notes), y: axisOf("y", all, plot, notes) };
  // Small layers keep all their rows; the large ones share what is left.
  let room = ROW_LIMIT;
  const inAll = (d: Drawn) => d.rows.length * repeats(d, panels);
  all.toSorted((a, b) => inAll(a) - inAll(b)).forEach((d, i) => {
    const times = repeats(d, panels);
    const thinned = thin(d.layer, d.rows, Math.floor(room / (all.length - i) / times));
    d.rows = inEveryPanel(thinned.rows, panels);
    room = Math.max(0, room - d.rows.length);
    if (thinned.note) notes.push(about(d) + thinned.note);
  });
  for (const channel of CHANNELS) {
    if (axes[channel].discrete && (channel === "x" ? plot.freeX : plot.freeY)) for (const d of all) d.rows = order(channel, axes[channel], d.rows);
  }
  const drawn = all.filter((d) => d.rows.length > 0);
  labelPanels(drawn, panels);
  const colors = coloring(plot, tables, drawn, theme, options.colors ?? new Map(), { nameOf: layerLabel, labelOf: nameOf, sorted }, notes);
  const shapes = shapesOf(drawn, notes);
  const beside = besideOf(drawn.filter(isBar), plot);
  const tips: Tip[] = [];
  for (const d of drawn) {
    shape(d, axes, plot, colors, beside, notes);
    tips[d.index] = tipOf(d, plot);
  }

  const references = drawn.length > 0 ? referenceRows(plot, drawn, axes) : [];
  const scales = { x: scaleOf("x", axes.x, plot, drawn), y: scaleOf("y", axes.y, plot, drawn) };
  // The signal is not named `cursor`, which is Vega's own, for the pointer.
  const overTicks = !axes.x.discrete && !plot.freeX && drawn.some((d) => d.x?.name === TICK);
  if (overTicks) references.push({ L: CURSOR });
  const rows = [...drawn.flatMap((d) => d.rows.map((row) => ({ ...row, L: d.index }))), ...inEveryPanel(references, panels)];
  for (const field of PANEL_FIELDS) {
    // Panels go by a number: names in an order are written into expressions, which not all can be.
    const places = new Map(panels[field]?.map((name, i) => [name, i]));
    if (places.size > 0) for (const row of rows) row[`${field}o`] = places.get(row[field]!);
  }

  const faceted = PANEL_FIELDS.some((field) => panels[field]);
  const ticks = ticksText(plot, tables);
  const said = [...new Set(notes)];
  const caption = options.caption ? wrapped([...(ticks ? [`Drawn from ${ticks}.`] : []), ...said], size.width, plot.style.fontSize) : [];
  const legendLines = Math.ceil(colors.domain.length / legendColumns(colors, plot, size.width)) || 1;
  const above = (plot.title ? 2.5 : 0) + 1.2 * caption.length + (plot.style.legend ? 1 + 1.5 * legendLines : 0);
  const frame = panelSize(panels, plot, size, above);
  const height = plot.style.height && Math.min(plot.style.height, frame.height);
  if (height !== undefined && height < plot.style.height!) said.push(`The panels are ${height} pixels high: higher ones do not fit in one drawing.`);
  const context: Frame = { plot, theme, axes, scales, colors, drawn, beside, shapes, panel: frame, width: size.width };
  const inner = {
    layer: [
      ...(overTicks ? [cursorSpec(theme)] : []),
      ...drawn.map((d) => layerSpec(d, context)),
      ...referenceSpecs(plot, scales, theme, new Set(references.map((row) => row.L))),
    ],
  };
  const facet = (field: PanelField, ref: string | undefined): Spec => ({ field, type: "nominal", sort: { field: `${field}o`, op: "min" }, header: headerOf(drawn, ref) });
  const body: Spec = !faceted
    ? { ...inner, width: size.width, height: height ?? size.height, autosize: { type: "fit", contains: "padding" } }
    : {
        ...(panels.fw
          ? { facet: facet("fw", plot.facet.wrap), columns: frame.columns }
          : { facet: { ...(panels.fc ? { column: facet("fc", plot.facet.column) } : {}), ...(panels.fr ? { row: facet("fr", plot.facet.row) } : {}) } }),
        spec: { ...inner, width: frame.width, height: frame.height },
        resolve: {
          scale: { x: plot.freeX ? "independent" : "shared", y: plot.freeY ? "independent" : "shared" },
          // Shared axes are at the bottom of the grid: far from the panels above its holes.
          ...(frame.holes ? { axis: { x: "independent" } } : {}),
        },
        spacing: { column: plot.freeY ? 16 : 12, row: 12 },
      };
  const spec = {
    $schema: "https://vega.github.io/schema/vega-lite/v6.json",
    ...(plot.title || caption.length > 0 ? { title: { text: plot.title, ...(caption.length > 0 ? { subtitle: caption } : {}) } } : {}),
    usermeta: { notes: said, ...(ticks ? { ticks } : {}) },
    data: { name: "rows" },
    params: [{ name: "highlight", value: null }, { name: "highlightKind", value: null }, { name: "cursorTick", value: null }],
    padding: 8,
    config: configOf(plot, theme, faceted),
    ...body,
  } as unknown as TopLevelSpec;
  const looks: Compiled["looks"] = [];
  for (const d of drawn) {
    const by = colors.of.get(d.index)!;
    const { mark, style } = d.layer;
    const extent = mark === "point" ? { size: style.size ?? USUAL.size } : mark === "line" || mark === "rule" ? { width: style.width ?? USUAL[mark] } : {};
    looks[d.index] = { opacity: opacityOf(d, drawn), ...extent, ...(by.by === "layer" ? { color: by.color } : by.by === "category" ? { categories: by.names } : {}) };
  }
  return {
    spec, rows, looks, tips, size,
    colors: colors.categories,
    discrete: { x: axes.x.discrete, y: axes.y.discrete },
    notes: said,
    empty: drawn.length === 0,
    panels: faceted ? { columns: frame.columns, lines: frame.lines, height } : null,
  };
}

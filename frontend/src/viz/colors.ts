// The colors of a plot's categories and layers. Each palette color is given once in a plot. A
// category keeps its color as others come and go and, where it can, in the run's other plots; a
// layer keeps its own whatever the others show.
import type { Layer, PlotDoc } from "./doc";
import { resolve, type PlotRow } from "./rows";
import type { Column, Table } from "./table";
import { colorOf, type Theme } from "./theme";

/** The places in the palette of a run's categories, by the column that colors by them. */
export type ColorMemory = Map<string, Map<string, number>>;

/** What a layer is colored by. */
export type ColoredBy = { by: "category"; names: string[] } | { by: "number" } | { by: "layer"; color: string; entry?: string };

export interface Coloring {
  categories: Map<string, string>;
  /** The scale and legend: the layers of a single color, then the categories. */
  domain: string[];
  range: string[];
  title: string | null;
  of: Map<number, ColoredBy>;
}

interface Colored {
  layer: Layer;
  index: number;
  /** Its name in the legend. */
  label: string;
  rows: PlotRow[];
  color?: Column;
}

/** The most categories that can have colors of their own. */
export const MOST_COLORS = 8;

/** Layers take the palette from here when categories take it from the start. */
const LAYERS_LAST = [6, 7, 5, 4, 3, 2, 1, 0];

export const byName = new Intl.Collator(undefined, { numeric: true });

/** The colors of the layers that no column colors, by name: by their ids, so in any order and whether they show or not. */
function layerColors(plot: PlotDoc, tables: Array<{ table: Table }>, theme: Theme, nameOf: (layer: Layer) => string): Map<string, string> {
  const column = (layer: Layer, i: number) => (layer.color ? resolve(tables[i]?.table, layer.color) : undefined);
  const unknown = (layer: Layer, i: number) => layer.color !== undefined && !tables[i]?.table.rows.length;
  const categorical = plot.layers.some((layer, i) => unknown(layer, i) || column(layer, i)?.type === "category");
  const plain = plot.layers.filter((layer, i) => !unknown(layer, i) && !column(layer, i)).sort((a, b) => byName.compare(a.id, b.id));
  const colors = new Map<string, string>();
  const names = [...new Set(plain.map(nameOf))];
  names.forEach((name, i) => colors.set(name, theme.series[categorical ? LAYERS_LAST[i] : i] ?? theme.muted));
  for (const layer of plain) if (layer.style.color) colors.set(nameOf(layer), colorOf(layer.style.color, theme));
  return colors;
}

/** The place of each name in the palette: that it had before, or the next. */
function remembered(memory: ColorMemory, column: string, names: string[], most: number): Map<string, number> {
  const known = memory.get(column) ?? new Map<string, number>();
  for (const name of names) if (!known.has(name) && known.size < most) known.set(name, known.size);
  memory.set(column, known);
  return known;
}

export function coloring(
  plot: PlotDoc,
  tables: Array<{ table: Table }>,
  drawn: Colored[],
  theme: Theme,
  memory: ColorMemory,
  { nameOf, labelOf, sorted }: { nameOf: (layer: Layer) => string; labelOf: (column: Column) => string; sorted: (names: Iterable<string>) => string[] },
  notes: string[],
): Coloring {
  const of: Coloring["of"] = new Map();
  const plain = drawn.filter((d) => !d.color);
  const own = layerColors(plot, tables, theme, nameOf);
  const colorOfLayer = (d: Colored) => own.get(nameOf(d.layer)) ?? theme.series[0];
  const columns = new Map<string, Colored[]>();
  for (const d of drawn) {
    if (d.color?.type === "number") of.set(d.index, { by: "number" });
    else if (d.color) columns.set(d.color.name, [...(columns.get(d.color.name) ?? []), d]);
  }

  const chosen = new Map(Object.entries(plot.style.colors ?? {}));
  const categories = new Map<string, string>();
  const taken = new Set(plain.map(colorOfLayer));
  const presentIn = new Map([...columns].map(([column, using]) => [column, new Set(using.flatMap((d) => [...new Set(d.rows.map((row) => String(row.c)))]))]));
  for (const present of presentIn.values()) {
    for (const [name, color] of chosen) {
      if (!present.has(name)) continue;
      categories.set(name, colorOf(color, theme));
      taken.add(categories.get(name)!);
    }
  }
  const titles = new Set<string>();
  for (const [column, using] of columns) {
    const present = presentIn.get(column)!;
    const free = () => theme.series.filter((color) => !taken.has(color));
    const wanting = [...present].filter((name) => !categories.has(name));
    const label = labelOf(using[0].color!);
    if (wanting.length > free().length) {
      notes.push(`${label} has ${present.size} values, more than there are colors to tell apart: all have one color.`);
      for (const d of using) of.set(d.index, { by: "layer", color: colorOf(d.layer.style.color ?? "series-1", theme) });
      continue;
    }
    const names = sorted(wanting);
    const places = remembered(memory, column, names, theme.series.length);
    const give = (name: string, color: string | undefined) => {
      if (color === undefined || taken.has(color)) return;
      categories.set(name, color);
      taken.add(color);
    };
    for (const name of names) if (places.has(name)) give(name, theme.series[places.get(name)!]);
    for (const name of names) if (!categories.has(name)) give(name, free()[0]);
    titles.add(label);
    for (const d of using) of.set(d.index, { by: "category", names: sorted(new Set(d.rows.map((row) => String(row.c)))) });
  }

  // A layer needs no entry of its own in the legend when nothing else is told apart.
  const numeric = [...of.values()].some((c) => c.by === "number");
  const entries = new Map<string, string>();
  const several = new Set(plain.map((d) => nameOf(d.layer))).size + columns.size + (numeric ? 1 : 0) > 1;
  for (const d of plain) {
    const entry = categories.has(d.label) ? `${d.label} (layer)` : d.label;
    of.set(d.index, { by: "layer", color: colorOfLayer(d), entry: several ? entry : undefined });
    if (several) entries.set(entry, colorOfLayer(d));
  }
  const names = sorted(categories.keys());
  return {
    categories,
    domain: [...entries.keys(), ...names],
    range: [...entries.values(), ...names.map((name) => categories.get(name)!)],
    title: titles.size === 1 && entries.size === 0 ? [...titles][0] : null,
    of,
  };
}

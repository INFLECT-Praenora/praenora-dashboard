// What the settings and the editor call things: the same in both.
import type { Derivation, Layer, Mark, Stat } from "./doc";
import { refOf } from "./rows";
import type { Scope } from "./scope";
import type { Column, Table } from "./table";
import type { Role } from "./types/spec";

export const MARK_WORDS: Record<Mark, string> = {
  line: "lines", point: "points", bar: "bars", band: "bands", histogram: "histogram", heatmap: "heatmap", rule: "reference line",
};

export const DERIVED_WORDS: Record<Derivation, string> = {
  intervals: "intervals of the ensemble",
  center: "median and mean of the ensemble",
  residuals: "each prediction against observations",
  ensemble: "the ensemble against observations",
  pit: "ranks of observations (PIT)",
  coverage: "coverage of intervals",
  pairs: "pairs of parameters",
};

export const STAT_WORDS: Record<Stat, string> = {
  mean: "mean", median: "median", min: "lowest", max: "highest", count: "how many there are",
  rms: "root mean square (RMS)", mae: "mean absolute value (MAE)",
};

export const PHASE_WORDS: Record<NonNullable<NonNullable<Layer["options"]>["phase"]>, string> = {
  forecast: "forecasts, observed later", fit: "fits, observed before", either: "forecasts, or else fits", all: "both",
};

export const SCOPES: Array<{ value: Scope["kind"]; label: string }> = [
  { value: "cursor", label: "the tick at the cursor" },
  { value: "upto", label: "all up to the cursor" },
  { value: "last", label: "the last few messages" },
  { value: "ticks", label: "ticks I choose" },
  { value: "all", label: "the whole run" },
];

/** A scope in words. */
export function scopeWords(scope: Scope): string {
  if (scope.kind === "last") return scope.n === 1 ? "the last message" : `the last ${scope.n} messages`;
  if (scope.kind === "ticks") return `the ticks ${scope.expr}`;
  return SCOPES.find((s) => s.value === scope.kind)!.label;
}

/** Words for columns whose names are made for programs (`variable_id`), by what they are. */
const ROLE_WORDS: Partial<Record<Role, string>> = {
  variable: "variable", series: "series", kind: "kind of prediction", parameter: "parameter", metric: "metric", candidate: "candidate",
  observation: "observation", draw: "draw", time: "time", issued: "issue time", quantile: "quantile",
};

/** What is usual, among the choices. */
export const usually = (words: string) => `${words} (usual)`;

/** What a layer is, for those who did not name it. */
export const layerWords = (layer: Layer) => layer.name || (layer.derive ? DERIVED_WORDS[layer.derive] : layer.table);

/** What a layer is and what draws it: this tells most from the others. */
const layerRowWords = (layer: Layer) => `${layerWords(layer)} (${MARK_WORDS[layer.mark]})`;

/** The layers of a plot, each by words of its own: those that are called the same are numbered. */
export function layerNames(layers: Layer[]): string[] {
  const seen = new Map<string, number>();
  return layers.map((layer) => {
    const words = layerRowWords(layer);
    const n = (seen.get(words) ?? 0) + 1;
    seen.set(words, n);
    return n === 1 ? words : `${words} ${n}`;
  });
}

/** What to call a column: as its type says, else by its role if it is the one that has it, else by its name. */
export function columnWords(table: Table, column: Column): string {
  const word = column.role && refOf(table, column).startsWith("@") ? ROLE_WORDS[column.role] : undefined;
  return column.label ?? word ?? column.name;
}

/** Columns to choose from, in words; with their names where two are called the same. */
export function columnChoices(table: Table, columns: Column[] = table.columns): Array<{ value: string; label: string }> {
  const words = columns.map((column) => columnWords(table, column));
  return columns.map((column, i) => {
    const alone = words.filter((word) => word === words[i]).length === 1 || words[i] === column.name;
    return { value: refOf(table, column), label: alone ? words[i] : `${words[i]} (${column.name})` };
  });
}

/** A table's columns by name, for those who want to know that too: after the words, where these differ. */
export function columnNames(table: Table): Array<{ value: string; label: string }> {
  return table.columns.map((column) => {
    const words = columnWords(table, column);
    return { value: column.name, label: words === column.name ? words : `${words} (${column.name})` };
  });
}

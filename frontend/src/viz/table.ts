// Tidy tables of a stream's messages. Every record array of a message is a table whose rows also
// carry the message's own scalars and its tick; a message type's description (types/) adds what
// the columns mean. Views and comparisons go by those roles, never by a message type's name.
import { describeType } from "./types";
import type { ColumnSpec, Holds, Role, TableSpec } from "./types/spec";

export type Cell = string | number | boolean | null;
export type DataRow = Record<string, Cell>;

/** A message as `POST /api/runs/{id}/message-data` answers it. */
export interface Message {
  idx: number;
  tick: number | null;
  logical_time: number | null;
  source: string;
  type: string | null;
  type_version: string | null;
  data: unknown;
  diagnostics: unknown;
  /** Some of its long strings were cut. */
  cut: boolean;
  bytes: number;
  /** Why it has no data. */
  error?: string;
}

/** A source's messages, as `GET /api/runs/{id}/streams` lists them. */
export interface StreamIndex {
  source: string;
  type: string | null;
  type_version: string | null;
  idx: number[];
  ticks: Array<number | null>;
  logical_times: Array<number | null>;
  bytes: number[];
}

export interface Column extends ColumnSpec {
  name: string;
  /** `number` when every value is one. */
  type: "number" | "category";
}

export interface Table {
  name: string;
  label: string;
  holds?: Holds;
  columns: Column[];
  rows: DataRow[];
}

/** The column holding the tick of a row's message. */
export const TICK = "tick";
const MAX_DEPTH = 3;

/** What a column of this name means, unless a message type says otherwise. */
const ROLES: Record<string, Role> = {
  time: "time",
  value: "value",
  series_id: "series",
  variable_id: "variable",
  candidate_id: "candidate",
  "x-candidate": "candidate",
  draw: "draw",
  prediction_kind: "kind",
  quantile: "quantile",
  issued_at: "issued",
  time_unit: "timeUnit",
  unit: "unit",
  status: "status",
  metric: "metric",
};

interface Extracted {
  /** Record arrays by path, with only the items' own fields. */
  arrays: Map<string, DataRow[]>;
  scalars: DataRow;
  diagnostics: DataRow;
}

const extracted = new WeakMap<Message, Extracted>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCell(value: unknown): value is Cell {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

function flatten(value: unknown, prefix = "", depth = 0, out: DataRow = {}): DataRow {
  if (!isRecord(value)) return out;
  for (const [key, v] of Object.entries(value)) {
    if (isCell(v)) out[prefix + key] = v;
    else if (depth < 2) flatten(v, `${prefix}${key}.`, depth + 1, out);
  }
  return out;
}

function findArrays(value: unknown, path: string, depth: number, out: Map<string, DataRow[]>): void {
  if (Array.isArray(value)) {
    if (value.every(isRecord)) out.set(path || "data", value.map((item) => flatten(item)));
  } else if (isRecord(value) && depth < MAX_DEPTH) {
    for (const [key, v] of Object.entries(value)) findArrays(v, path ? `${path}.${key}` : key, depth + 1, out);
  }
}

function extract(message: Message): Extracted {
  let found = extracted.get(message);
  if (!found) {
    found = { arrays: new Map(), scalars: flatten(message.data), diagnostics: flatten(message.diagnostics) };
    findArrays(message.data, "", 0, found.arrays);
    extracted.set(message, found);
  }
  return found;
}

/** An item's row: its own fields first, then the message's; `tick` is always the envelope's. */
function rowOf(item: DataRow, scalars: DataRow, tick: number | null): DataRow {
  const row: DataRow = {};
  for (const key in item) row[key === TICK ? "data.tick" : key] = item[key];
  for (const key in scalars) row[key === TICK || Object.hasOwn(item, key) ? `message.${key}` : key] = scalars[key];
  row[TICK] = tick;
  return row;
}

export function makeTable(
  name: string,
  rows: DataRow[],
  options: { label?: string; holds?: Holds; columns?: Record<string, ColumnSpec> } = {},
): Table {
  const types = new Map<string, Column["type"] | null>();
  for (const row of rows) {
    for (const key in row) {
      const known = types.get(key);
      if (known === "category") continue;
      if (row[key] === null) {
        if (known === undefined) types.set(key, null);
      } else types.set(key, typeof row[key] === "number" ? "number" : "category");
    }
  }
  const columns = [...types].map(([key, type]) => ({
    name: key,
    type: type ?? "number",
    ...(Object.hasOwn(ROLES, key) ? { role: ROLES[key] } : {}),
    ...(options.columns && Object.hasOwn(options.columns, key) ? options.columns[key] : {}),
  }));
  return { name, label: options.label ?? name, holds: options.holds, columns, rows };
}

/** Tables that every stream has; a record array of such a name goes by its place in the message. */
const OWN = new Set(["message", "numbers", "diagnostics", "diagnostic numbers"]);

/** Whether a table is made of what messages say once, as those of every type do. */
export const ofWholeMessages = ({ name }: Table) => OWN.has(name);

/** The tables of a stream's messages (all of one `type`), those its description names first. */
export function tablesOf(type: string | null, messages: Message[]): Table[] {
  const parts = messages.map((message) => ({ message, ...extract(message) }));
  const paths = [...new Set(parts.flatMap((p) => [...p.arrays.keys()]))];
  const tables: Table[] = [];
  const described = new Set<string>();
  for (const spec of describeType(type)?.tables ?? []) {
    if (!paths.includes(spec.path)) continue;
    described.add(spec.path);
    const rows = parts.flatMap(({ message, arrays, scalars }) => {
      const members = spec.join && indexBy(arrays.get(spec.join.path), spec.join.on);
      return (arrays.get(spec.path) ?? []).flatMap((item) =>
        describedRows(spec, item, members).map((r) => rowOf(r, scalars, message.tick)),
      );
    });
    tables.push(makeTable(spec.name, rows, spec));
  }
  for (const path of paths) {
    if (described.has(path)) continue;
    const rows = parts.flatMap(({ message, arrays, scalars }) =>
      (arrays.get(path) ?? []).map((item) => rowOf(item, scalars, message.tick)),
    );
    tables.push(makeTable(OWN.has(path) ? `data.${path}` : path, rows));
  }
  const own = parts.map(({ message, scalars }) => rowOf({}, scalars, message.tick));
  tables.push(makeTable("message", own, { label: "messages" }));
  addNumbers(tables, "numbers", own);
  if (parts.some((p) => Object.keys(p.diagnostics).length > 0)) {
    const given = parts.map(({ message, diagnostics }) => rowOf(diagnostics, {}, message.tick));
    tables.push(makeTable("diagnostics", given));
    addNumbers(tables, "diagnostic numbers", given);
  }
  return tables;
}

/** The numbers of one-row-per-message tables in long form, to plot them all over ticks. */
function addNumbers(tables: Table[], name: string, rows: DataRow[]): void {
  const long = rows.flatMap((row) =>
    Object.entries(row)
      .filter(([key, value]) => key !== TICK && typeof value === "number")
      .map(([field, value]) => ({ field, value, tick: row[TICK] })),
  );
  if (long.length > 0) tables.push(makeTable(name, long, { holds: "numbers", columns: { field: { label: "number" } } }));
}

function indexBy(rows: DataRow[] | undefined, key: string): Map<Cell, DataRow> {
  return new Map((rows ?? []).map((row) => [row[key], row]));
}

function describedRows(spec: TableSpec, item: DataRow, members: Map<Cell, DataRow> | undefined): DataRow[] {
  const row: DataRow = {};
  const long: Array<[string, Cell]> = [];
  for (const key in item) {
    if (spec.unpivot && key.startsWith(spec.unpivot.prefix)) long.push([key.slice(spec.unpivot.prefix.length), item[key]]);
    else if (!spec.drop?.some((prefix) => key.startsWith(prefix))) row[key] = item[key];
  }
  const member = spec.join && members?.get(item[spec.join.on]);
  if (member) for (const key in member) if (key !== spec.join!.on) row[`member.${key}`] = member[key];
  for (const name in spec.columns) {
    const preset = spec.columns[name].default;
    if (preset !== undefined) row[name] ??= preset;
  }
  if (spec.censored) row.shown = shownAt(row, spec.censored);
  if (!spec.unpivot) return [row];
  const { name } = spec.unpivot;
  return long.filter(([, value]) => typeof value === "number").map(([key, value]) => ({ ...row, [name]: key, value }));
}

function shownAt(row: DataRow, { value, by, lower, upper }: NonNullable<TableSpec["censored"]>): Cell {
  if (typeof row[value] === "number") return row[value];
  if (row[by] === "left") return row[upper] ?? null;
  if (row[by] === "right") return row[lower] ?? null;
  const [low, high] = [row[lower], row[upper]];
  return row[by] === "interval" && typeof low === "number" && typeof high === "number" ? (low + high) / 2 : null;
}

/** The first column with a role. */
export function columnWith(table: Table, role: Role): string | undefined {
  return table.columns.find((c) => c.role === role)?.name;
}

const known = new WeakMap<Table, Map<string, unknown>>();

/** What is made of a table, made once however often it is asked for. */
export function onceFor<T>(table: Table, id: string, make: () => T): T {
  const made = known.get(table) ?? new Map<string, unknown>();
  known.set(table, made);
  if (!made.has(id)) made.set(id, make());
  return made.get(id) as T;
}

/** The values of a column, each once. */
export const valuesIn = (table: Table, name: string): Set<Cell> =>
  onceFor(table, JSON.stringify(["values", name]), () => new Set(table.rows.map((row) => row[name] ?? null)));

/** The most rows that share the values of these columns. */
export function mostAlike(table: Table, names: string[]): number {
  return onceFor(table, JSON.stringify(["alike", names]), () => {
    const counts = new Map<string, number>();
    let most = 0;
    for (const row of table.rows) {
      const id = JSON.stringify(names.map((name) => row[name] ?? null));
      counts.set(id, (counts.get(id) ?? 0) + 1);
      most = Math.max(most, counts.get(id)!);
    }
    return most;
  });
}

/** Whether a column has one value for all rows that share those of these columns. */
export function fixedBy(table: Table, names: string[], column: string): boolean {
  return onceFor(table, JSON.stringify(["fixed", names, column]), () => {
    const seen = new Map<string, Cell>();
    return table.rows.every((row) => {
      const id = JSON.stringify(names.map((name) => row[name] ?? null));
      if (!seen.has(id)) seen.set(id, row[column] ?? null);
      return seen.get(id) === (row[column] ?? null);
    });
  });
}

const UNIT_ROLES: Partial<Record<Role, "unit" | "timeUnit">> = {
  time: "timeUnit", issued: "timeUnit", value: "unit", shown: "unit", lower: "unit", upper: "unit",
};

/** The role of the column that holds the units of another. */
export function unitRole({ role, unitRole: said }: Column): "unit" | "timeUnit" | undefined {
  return said ?? (role && UNIT_ROLES[role]);
}

/** The unit of a table's values or times, when all its rows have the same. */
export function unitIn(table: Table, role: "unit" | "timeUnit"): string | undefined {
  const name = columnWith(table, role);
  if (name === undefined) return undefined;
  const values = new Set(table.rows.map((row) => row[name] ?? null));
  values.delete(null);
  return values.size === 1 ? String([...values][0]) : undefined;
}

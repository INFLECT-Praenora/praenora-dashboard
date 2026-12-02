// How a message's data can be shown: as a JSON tree, as tables of its record arrays, or as
// time series when records carry numeric `time` and `value`.

export type RendererKind = "json" | "table" | "series";

export type Row = Record<string, unknown>;

export interface RecordArray {
  path: string;
  rows: Row[];
}

export interface Series {
  name: string;
  points: Array<[number, number]>;
}

const MAX_DEPTH = 3;
const ID_FIELDS = ["series_id", "variable_id", "id", "name"];

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function findRecordArrays(data: unknown, path = "", depth = 0): RecordArray[] {
  if (Array.isArray(data)) {
    return data.length > 0 && data.every(isRow) ? [{ path, rows: data }] : [];
  }
  if (!isRow(data) || depth >= MAX_DEPTH) return [];
  return Object.entries(data).flatMap(([key, value]) =>
    findRecordArrays(value, path ? `${path}.${key}` : key, depth + 1),
  );
}

function isTimeValue(rows: Row[]): boolean {
  return rows.every((r) => typeof r.time === "number" && (typeof r.value === "number" || r.value === null));
}

export function detectRenderers(data: unknown): RendererKind[] {
  const arrays = findRecordArrays(data);
  const kinds: RendererKind[] = ["json"];
  if (arrays.length > 0) kinds.push("table");
  if (arrays.some((a) => isTimeValue(a.rows))) kinds.push("series");
  return kinds;
}

export function toSeries(rows: Row[]): Series[] {
  const keys = ID_FIELDS.filter((k) => rows.some((r) => typeof r[k] === "string"));
  const groups = new Map<string, Series>();
  for (const row of rows) {
    if (typeof row.time !== "number" || typeof row.value !== "number") continue;
    const name = keys.map((k) => String(row[k] ?? "")).join(" · ") || "value";
    if (!groups.has(name)) groups.set(name, { name, points: [] });
    groups.get(name)!.points.push([row.time, row.value]);
  }
  for (const s of groups.values()) s.points.sort((a, b) => a[0] - b[0]);
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function seriesArrays(data: unknown): RecordArray[] {
  return findRecordArrays(data).filter((a) => isTimeValue(a.rows));
}

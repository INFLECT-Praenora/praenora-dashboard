// The table each layer of a plot draws, from the messages of a run.
import { center, coverage, ensemble, intervals, pairs, pit, residuals, type Derived } from "./compare";
import type { Derivation, Layer, PlotDoc } from "./doc";
import { selectTicks, unreadable } from "./scope";
import { columnWith, makeTable, tablesOf, type Message, type StreamIndex, type Table } from "./table";

export interface RunData {
  streams: StreamIndex[];
  /** A message, when it was loaded. */
  message: (idx: number) => Message | undefined;
}

export interface LayerTable {
  table: Table;
  notes: string[];
  /** The ticks its messages are of, and those of the observations it is compared with. */
  ticks?: number[];
  againstTicks?: number[];
  /** How many of its messages are not loaded (yet). */
  missing?: number;
}

/** The most a layer loads, by its messages' size in the trace. */
export const LAYER_BYTES = 32 * 1024 * 1024;

/** Derivations that compare predictions with observations. */
export const COMPARES: Derivation[] = ["residuals", "ensemble", "pit", "coverage"];

/** The stream that a source of a plot stands for, given the type of its messages. */
export type StreamOf = (source: string, type?: string) => StreamIndex | undefined;

/** The sources of a plot with the types of their messages, those of visible layers first. */
export function sourcesOf({ layers }: Pick<PlotDoc, "layers">): { all: Array<{ source: string; type?: string }>; typeOf: (source: string, type?: string) => string | undefined } {
  const all = [...layers.filter((l) => !l.hidden), ...layers.filter((l) => l.hidden)]
    .flatMap((l) => [{ source: l.source, type: l.type }, ...(l.against ? [{ source: l.against, type: l.againstType }] : [])]);
  // A source without a type is that of the same name with one.
  const typed = new Map<string, string>();
  for (const { source, type } of all) if (type !== undefined && !typed.has(source)) typed.set(source, type);
  return { all, typeOf: (source, type) => type ?? typed.get(source) };
}

/**
 * Finds the streams that the sources of a plot stand for: that of the same name or, in another run,
 * the only one of its type that no other source has. So layers of two modules never draw the same
 * messages. A name can stand for two types, since the plot may come from another run.
 */
export function streamsOf(plot: Pick<PlotDoc, "layers">, streams: StreamIndex[]): StreamOf {
  const { all, typeOf } = sourcesOf(plot);
  const idOf = (source: string, type: string | undefined) => JSON.stringify([source, typeOf(source, type)]);
  const wanted = new Map(all.map(({ source, type }) => [idOf(source, type), { source, type: typeOf(source, type) }]));
  const found = new Map<string, StreamIndex>();
  for (const [id, { source, type }] of wanted) {
    const named = streams.find((s) => s.source === source);
    if (named && (type === undefined || named.type === null || named.type === type)) found.set(id, named);
  }
  for (const [id, { type }] of wanted) {
    if (found.has(id) || type === undefined) continue;
    const taken = new Set(found.values());
    const alike = streams.filter((s) => s.type === type && !taken.has(s));
    if (alike.length === 1) found.set(id, alike[0]);
  }
  return (source, type) => found.get(idOf(source, type));
}

export interface Needs {
  stream?: StreamIndex;
  /** Positions in the stream of its messages in scope: the latest that fit in `LAYER_BYTES`. */
  at: number[];
  /** How many earlier messages in scope did not fit. */
  left: number;
  /** The observations to compare with: the messages (`idx`) that fit, and how many did not. */
  against?: { stream: StreamIndex; idx: number[]; left: number };
}

/** The latest of the messages at these positions that fit in `LAYER_BYTES`, one at least, and how many do not. */
function fitting(stream: StreamIndex, positions: number[]): { at: number[]; left: number } {
  let first = positions.length;
  for (let bytes = 0; first > 0; first--) {
    bytes += stream.bytes[positions[first - 1]];
    if (bytes > LAYER_BYTES && first < positions.length) break;
  }
  return { at: positions.slice(first), left: first };
}

/** The messages a layer is made of. */
export function needsOf(layer: Layer, streamOf: StreamOf, cursor: number | null): Needs {
  const stream = streamOf(layer.source, layer.type);
  if (!stream || layer.hidden) return { stream, at: [], left: 0 };
  const needs = { stream, ...fitting(stream, selectTicks(stream.ticks, layer.ticks, cursor)) };
  const compares = layer.derive !== undefined && COMPARES.includes(layer.derive);
  const observed = compares && layer.against ? streamOf(layer.against, layer.againstType) : undefined;
  if (!observed) return needs;
  const { at, left } = fitting(observed, observed.idx.map((_, i) => i));
  return { ...needs, against: { stream: observed, idx: at.map((i) => observed.idx[i]), left } };
}

/** The table of a message type's observations, or the first that has times and values. */
export function observationsIn(tables: Table[]): Table | undefined {
  return (
    tables.find((t) => t.holds === "observations") ??
    tables.find((t) => columnWith(t, "time") !== undefined && columnWith(t, "value") !== undefined)
  );
}

const EMPTY = makeTable("", []);
// Tables are computed again only when the messages or options they come from change: a plot is
// compiled again for a color, and every time the cursor moves.
interface Known extends Derived {
  /** The drawing it was last used for. */
  round: number;
}
const computed = new WeakMap<RunData["message"], Map<string, Known>>();
const KEPT = 32;
/** The most rows of computed tables kept, beside those of the current drawing. */
const KEPT_ROWS = 300_000;
let round = 0;

function remember(data: RunData, id: string, compute: () => Derived): Derived {
  let known = computed.get(data.message);
  if (!known) computed.set(data.message, (known = new Map()));
  const found = { ...(known.get(id) ?? compute()), round };
  known.delete(id);
  known.set(id, found);
  let rows = 0;
  for (const { table } of known.values()) rows += table.rows.length;
  for (const [key, { table, round: used }] of known) {
    if ((known.size <= KEPT && rows <= KEPT_ROWS) || used === round) break;
    known.delete(key);
    rows -= table.rows.length;
  }
  return found;
}

function derive(layer: Layer, table: Table, observations: Table | undefined, cursor: number | null): Derived {
  const { knownOnly, parameters, ...options } = layer.options ?? {};
  const compare = { ...options, known: knownOnly ? cursor : null };
  switch (layer.derive!) {
    case "intervals":
      return intervals(table, options);
    case "center":
      return center(table, options);
    case "pairs":
      if (columnWith(table, "parameter") === undefined) return { table: EMPTY, notes: [`${table.name} holds no parameters to pair.`] };
      return pairs(table, parameters);
    default: {
      if (!observations) return { table: EMPTY, notes: ["There are no observations to compare with."] };
      const compute = { residuals, ensemble, pit, coverage }[layer.derive as "residuals" | "ensemble" | "pit" | "coverage"];
      return compute(table, observations, compare);
    }
  }
}

function layerTable(layer: Layer, data: RunData, streamOf: StreamOf, cursor: number | null): LayerTable {
  if (layer.hidden) return { table: EMPTY, notes: [] };
  const { stream, at, left, against } = needsOf(layer, streamOf, cursor);
  if (!stream) {
    const other = data.streams.some((s) => s.source === layer.source);
    return { table: EMPTY, notes: [other ? `The messages of ${layer.source} are not of the type ${layer.type}.` : `This run has no messages of ${layer.source}.`] };
  }
  const load = (idx: number[]) => idx.flatMap((i) => data.message(i) ?? []);
  const messages = load(at.map((i) => stream.idx[i]));
  const observed = against ? load(against.idx) : [];
  const ticks = messages.flatMap((m) => m.tick ?? []);
  const missing = at.length - messages.length + ((against?.idx.length ?? 0) - observed.length);
  const known = layer.options?.knownOnly ? cursor : null;
  const id = JSON.stringify([
    stream.source, layer.table, layer.derive, layer.derive && [layer.options, known, against?.stream.source, observed.map((m) => m.idx)],
    messages.map((m) => m.idx),
  ]);
  const { table, notes } = remember(data, id, () => {
    const own = tablesOf(stream.type, messages).find((t) => t.name === layer.table);
    if (!own) {
      const absent = messages.length > 0 ? [`The messages of ${stream.source} have no table ${layer.table}.`] : [];
      return { table: EMPTY, notes: absent };
    }
    if (!layer.derive) return { table: own, notes: [] };
    return derive(layer, own, against && observationsIn(tablesOf(against.stream.type, observed)), cursor);
  });
  const late = layer.ticks.kind === "cursor" && cursor !== null && ticks.length === 1 && ticks[0] !== cursor;
  const chosen = layer.ticks.kind === "ticks" && at.length === 0 ? layer.ticks.expr : undefined;
  const untimely = chosen === undefined ? [] : [unreadable(layer.ticks) ?? `${stream.source} has no message at the ticks ${chosen}.`];
  const silent = late ? [`${stream.source} has no message at tick ${cursor}: shows that of tick ${ticks[0]}.`] : [];
  const latest = (n: number, more: number, of: StreamIndex) => `the latest ${n} of ${n + more} messages of ${of.source}: more take too much memory.`;
  const cut = [
    ...(left > 0 ? [`Draws ${latest(at.length, left, stream)}`] : []),
    ...(against && against.left > 0 ? [`Compares with ${latest(against.idx.length, against.left, against.stream)}`] : []),
  ];
  const unread = messages.filter((m) => m.error).length;
  const failed = unread > 0 ? [`${unread} message${unread === 1 ? "" : "s"} of ${stream.source} could not be read.`] : [];
  return { table, notes: [...notes, ...untimely, ...silent, ...cut, ...failed], ticks, againstTicks: observed.flatMap((m) => m.tick ?? []), missing };
}

export function layerTables(plot: PlotDoc, data: RunData, cursor: number | null): LayerTable[] {
  round += 1;
  const streamOf = streamsOf(plot, data.streams);
  return plot.layers.map((layer) => layerTable(layer, data, streamOf, cursor));
}

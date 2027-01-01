// Uses a saved plot in a run whose streams may have other names. A plot names sources; what counts
// is the type of their messages. The source that the plot is about (its leading layer's) can stand
// for each stream of its type; the others then go with it.
import { leading, type Derivation, type Layer, type PlotDoc } from "./doc";
import { sourcesOf } from "./layers";
import { resolve } from "./rows";
import { columnWith, type StreamIndex, type Table } from "./table";
import type { Role } from "./types/spec";
import type { StreamSample } from "./views";

/** A way to use a plot in a run: the plot with the run's sources, and the streams that tell it from others. */
export interface Way {
  name: string;
  plot: PlotDoc;
}

/** A source that a plot draws or compares with. */
interface Slot {
  source: string;
  type?: string;
  /** Without it, the plot shows something else. */
  needed: boolean;
}

const NEEDS: Record<Derivation, Role[]> = {
  intervals: ["time", "value"], center: ["time", "value"], residuals: ["time", "value"], ensemble: ["time", "value"],
  pit: ["time", "value"], coverage: ["time", "value"], pairs: ["parameter", "candidate"],
};

/** Computed tables that need several members, or quantiles, as the built-in views of them do. */
const OF_MEMBERS: Derivation[] = ["intervals", "pit", "coverage"];
const MEMBERS: Role[] = ["candidate", "draw", "quantile"];

/** One name can stand for two types: a plot that was used in another run may have it so. */
const slotId = ({ source, type }: Pick<Slot, "source" | "type">) => JSON.stringify([source, type]);

function slotsOf(plot: PlotDoc, main: Layer): Slot[] {
  const slots = new Map<string, Slot>();
  const { typeOf } = sourcesOf(plot);
  const add = (source: string, given: string | undefined, needed: boolean) => {
    const slot = { source, type: typeOf(source, given) };
    slots.set(slotId(slot), { ...slot, needed: needed || (slots.get(slotId(slot))?.needed ?? false) });
  };
  add(main.source, main.type, true);
  for (const layer of plot.layers) {
    add(layer.source, layer.type, !layer.hidden && layer.type !== undefined && layer.type === main.type);
    if (layer.against) add(layer.against, layer.againstType, !layer.hidden);
  }
  return [...slots.values()];
}

const isOf = ({ source, type }: Slot, stream: StreamIndex) => (type === undefined ? stream.source === source : stream.type === type);
const stepOf = (source: string) => source.split(".")[0];
const variablesIn = (tables: Table[]) =>
  new Set(tables.flatMap((table) => {
    const name = columnWith(table, "variable");
    return name === undefined ? [] : table.rows.map((row) => row[name]);
  }));

/** Why a stream's messages cannot be drawn by the layers of the source that the plot is about. */
function unfit(plot: PlotDoc, main: Layer, { tables }: StreamSample): string | undefined {
  for (const layer of plot.layers.filter((l) => l.source === main.source && (l.type ?? main.type) === main.type && !l.hidden && l.mark !== "rule")) {
    const table = tables.find((t) => t.name === layer.table);
    if (!table) return `the table ${layer.table}`;
    const refs = layer.derive ? NEEDS[layer.derive].map((role) => `@${role}`) : [layer.x, layer.x2, layer.y, layer.y2];
    const absent = refs.find((ref) => ref !== undefined && !resolve(table, ref));
    if (absent) return absent.startsWith("@") ? `a ${absent.slice(1)}` : `the column ${absent}`;
    if (layer.derive && OF_MEMBERS.includes(layer.derive) && !MEMBERS.some((role) => columnWith(table, role) !== undefined)) return "a candidate, draw or quantile";
  }
  return undefined;
}

/** The streams for the slots of a plot, by `slotId`, when this one is what it is about; none when one lacks. */
function assigned(slots: Slot[], main: StreamSample, samples: StreamSample[]): Map<string, StreamSample> | undefined {
  const [lead, ...others] = slots;
  const found = new Map([[slotId(lead), main]]);
  const free = (slot: Slot) => samples.filter((s) => isOf(slot, s.stream) && ![...found.values()].includes(s));
  const wanted = variablesIn(main.tables);
  // With another main stream, a source of the old name may be the other's: it must earn its place.
  const own = main.stream.source === lead.source;
  const named = (slot: Slot) => free(slot).find((s) => s.stream.source === slot.source);
  if (own) for (const slot of others) if (named(slot)) found.set(slotId(slot), named(slot)!);
  for (const slot of others) {
    if (found.has(slotId(slot))) continue;
    const score = ({ stream, tables }: StreamSample) => {
      const shared = [...variablesIn(tables)].filter((name) => wanted.has(name)).length;
      return shared * 4 + (stepOf(stream.source) === stepOf(main.stream.source) ? 2 : 0) + (stream.source === slot.source ? 1 : 0);
    };
    const [best] = free(slot).sort((a, b) => score(b) - score(a));
    if (best) found.set(slotId(slot), best);
    else if (slot.needed) return undefined;
  }
  return found;
}

/** The ways to use a plot in a run, that of the plot's own sources first. */
export function reused(plot: PlotDoc, samples: StreamSample[]): Way[] {
  const main = leading(plot);
  if (!main) return [];
  const slots = slotsOf(plot, main);
  const { typeOf } = sourcesOf(plot);
  const ways = samples.filter((s) => isOf(slots[0], s.stream) && !unfit(plot, main, s)).flatMap((candidate) => {
    const found = assigned(slots, candidate, samples);
    if (!found) return [];
    const to = (source: string, type?: string) => found.get(slotId({ source, type: typeOf(source, type) }))?.stream.source ?? source;
    // Sources that could have been others are named.
    const others = slots.slice(1).filter((slot) => found.has(slotId(slot)) && samples.filter((s) => isOf(slot, s.stream)).length > 1);
    const name = [candidate.stream.source, ...(others.length > 0 ? [`with ${others.map((slot) => to(slot.source, slot.type)).join(", ")}`] : [])].join(" ");
    const layers = plot.layers.map((layer) => ({ ...layer, source: to(layer.source, layer.type), ...(layer.against ? { against: to(layer.against, layer.againstType) } : {}) }));
    return [{ name, plot: { ...plot, layers }, own: slots.filter((slot) => found.get(slotId(slot))?.stream.source === slot.source).length }];
  });
  return ways.sort((a, b) => b.own - a.own).map(({ name, plot: made }) => ({ name, plot: made }));
}

/** The streams that a plot may stand for whose messages are not known yet: before, it could take the wrong ones. */
export function awaited(plot: PlotDoc, streams: StreamIndex[], samples: StreamSample[]): string[] {
  const main = leading(plot);
  const slots = main ? slotsOf(plot, main) : [];
  const unknown = streams.filter((stream) => stream.idx.length > 0 && !samples.some((sample) => sample.stream.source === stream.source));
  return unknown.filter((stream) => slots.some((slot) => isOf(slot, stream))).map((stream) => stream.source);
}

/** Why a plot cannot be used in a run. */
export function lacking(plot: PlotDoc, samples: StreamSample[]): string | undefined {
  if (reused(plot, samples).length > 0) return undefined;
  const main = leading(plot);
  if (!main) return "has no layers";
  const nameOf = (slot: Slot) => slot.type ?? slot.source;
  const slots = slotsOf(plot, main).filter((slot) => slot.needed);
  const streams = (slot: Slot) => samples.filter((s) => isOf(slot, s.stream));
  for (const slot of slots) if (streams(slot).length === 0) return `needs messages of ${nameOf(slot)}`;
  const reasons = streams(slots[0]).map((s) => unfit(plot, main, s));
  if (reasons.every((reason) => reason !== undefined)) return `needs ${reasons[0]} in the messages of ${nameOf(slots[0])}`;
  for (const slot of slots) {
    const wanted = slots.filter((other) => nameOf(other) === nameOf(slot)).length;
    const there = streams(slot).length;
    if (wanted > there) return `needs ${wanted} streams of ${nameOf(slot)}, there ${there === 1 ? "is" : "are"} ${there}`;
  }
  return "does not fit this run";
}

/** What a plot has of the run it was made in, which another may not have, besides what it was opened with. */
export function ofThisRun(plot: PlotDoc, original?: PlotDoc): string[] {
  const more = (chosen: (layer: Layer) => unknown[]) => {
    const all = (of: PlotDoc | undefined) => new Set(of?.layers.flatMap(chosen).map((choice) => JSON.stringify(choice)));
    const known = all(original);
    return [...all(plot)].some((choice) => !known.has(choice));
  };
  return [
    ...(more((l) => l.filters) ? ["values left out"] : []),
    ...(more((l) => (l.ticks.kind === "ticks" ? [l.ticks] : [])) ? ["ticks chosen"] : []),
  ];
}

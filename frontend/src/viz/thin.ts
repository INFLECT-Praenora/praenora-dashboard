// Keeps a drawing within a number of rows. What is left out is spread evenly over the rows of each
// color, shape and panel, so that none of them disappears and no order of the rows shows.
import type { Layer } from "./doc";
import type { PlotRow } from "./rows";

/** The multiples of this, modulo 1, fill the range from 0 to 1 evenly, however many are taken. */
const GOLDEN = (Math.sqrt(5) - 1) / 2;
const NAMES: Partial<Record<Layer["mark"], string>> = { bar: "bars", histogram: "bars", heatmap: "cells", rule: "lines" };

const groupOf = (r: PlotRow) => `${r.c}\u0000${r.s}\u0000${r.fc}\u0000${r.fr}\u0000${r.fw}`;

/** The order in which to keep items: evenly among those of a group, each group's first before all. */
function priorities<T>(items: T[], group: (item: T) => string): Float64Array {
  const seen = new Map<string, number>();
  return Float64Array.from(items, (item) => {
    const id = group(item);
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return (n * GOLDEN) % 1;
  });
}

function thinPoints(drawn: PlotRow[], limit: number): PlotRow[] {
  const order = priorities(drawn, groupOf);
  const last = order.toSorted()[limit - 1];
  let ties = limit - order.reduce((n, p) => n + (p < last ? 1 : 0), 0);
  return drawn.filter((_, i) => order[i] < last || (order[i] === last && ties-- > 0));
}

/** The lowest and the highest point of each of `count` stretches of a line. */
function extremes(line: PlotRow[], count: number): PlotRow[] {
  const along = line.toSorted((a, b) => Number(a.x) - Number(b.x));
  const kept: PlotRow[] = [];
  const top = (r: PlotRow) => Number(r.y2 ?? r.y);
  for (let i = 0; i < count; i++) {
    const [from, to] = [Math.floor((i * along.length) / count), Math.floor(((i + 1) * along.length) / count)];
    if (from === to) continue;
    let [low, high] = [from, from];
    for (let at = from; at < to; at++) {
      if (Number(along[at].y) < Number(along[low].y)) low = at;
      if (top(along[at]) > top(along[high])) high = at;
    }
    for (const at of new Set([Math.min(low, high), Math.max(low, high)])) kept.push(along[at]);
  }
  return kept;
}

function thinLines(drawn: PlotRow[], limit: number): { rows: PlotRow[]; note: string } {
  const lines = new Map<string, PlotRow[]>();
  for (const row of drawn) {
    const id = `${row.g}\u0000${groupOf(row)}`;
    const line = lines.get(id);
    if (line) line.push(row);
    else lines.set(id, [row]);
  }
  const all = [...lines.values()];
  const order = priorities(all, (line) => groupOf(line[0]));
  const kept = new Set<PlotRow[]>();
  let count = 0;
  for (const i of [...all.keys()].sort((a, b) => order[a] - order[b])) {
    if (kept.size > 0 && count + all[i].length > limit) break;
    kept.add(all[i]);
    count += all[i].length;
  }
  const notes = kept.size < all.length ? [`Draws ${kept.size} of ${all.length} lines.`] : [];
  if (count <= limit) return { rows: drawn.length === count ? drawn : all.filter((line) => kept.has(line)).flat(), note: notes.join(" ") };
  const [line] = kept;
  const rows = extremes(line, Math.max(1, Math.floor(limit / 2)));
  return { rows, note: [...notes, `Draws the lowest and highest points of each stretch of a line, ${rows.length} of ${line.length}.`].join(" ") };
}

/** At most `limit` of a layer's rows, and what was left out: points, whole lines, or the first of other marks. */
export function thin(layer: Layer, drawn: PlotRow[], limit: number): { rows: PlotRow[]; note?: string } {
  const most = Math.max(1, limit);
  if (drawn.length <= most) return { rows: drawn };
  if (layer.mark === "point") return { rows: thinPoints(drawn, most), note: `Draws ${most} of ${drawn.length} points.` };
  if (layer.mark === "line" || layer.mark === "band") return thinLines(drawn, most);
  return { rows: drawn.slice(-most), note: `Draws the last ${most} of ${drawn.length} ${NAMES[layer.mark]}.` };
}

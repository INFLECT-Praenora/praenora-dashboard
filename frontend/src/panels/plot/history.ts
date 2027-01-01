// The steps of a Plot panel, for undo and redo, and the changed plots it was left with. A step
// holds the whole document (they share what they have in common) with what it was opened as.
import { readPlot, type PlotDoc } from "../../viz/doc";

/** A plot, and the document that its view opened with, to go back to. */
export interface Shown {
  plot: PlotDoc;
  original?: PlotDoc;
}

export interface History {
  past: Shown[];
  future: Shown[];
}

export const LONGEST = 100;
/** The most changed plots that the gallery keeps. */
export const MOST_LEFT = 10;

const inOrder = <T>(list: T[]): T[] => [...list].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

/** A document as text, the same for all that say the same: `readPlot` puts the fields in order, this what has none. */
function saying(plot: PlotDoc): string {
  const read = readPlot(plot);
  if (!read) return "";
  const { colors } = read.style;
  const layers = read.layers.map((layer) => ({
    ...layer,
    lines: inOrder(layer.lines),
    filters: inOrder(layer.filters.map((f) => ({ ...f, ...(f.in ? { in: inOrder(f.in) } : {}), ...(f.notIn ? { notIn: inOrder(f.notIn) } : {}) }))),
  }));
  return JSON.stringify({ ...read, layers, style: { ...read.style, colors: colors && inOrder(Object.entries(colors)) } });
}

/** Whether two documents say the same. */
export function same(a: PlotDoc | undefined, b: PlotDoc | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && saying(a) === saying(b));
}

/** The history after a change, unless nothing changed. */
export function recorded(history: History, before: Shown | undefined, next: Shown): History {
  if (!before || same(before.plot, next.plot)) return history;
  return { past: [...history.past, before].slice(-LONGEST), future: [] };
}

export function undone({ past, future }: History, now: Shown): { history: History; shown: Shown } | undefined {
  const shown = past.at(-1);
  return shown && { shown, history: { past: past.slice(0, -1), future: [now, ...future] } };
}

export function redone({ past, future }: History, now: Shown): { history: History; shown: Shown } | undefined {
  const [shown, ...rest] = future;
  return shown && { shown, history: { past: [...past, now], future: rest } };
}

/** After a plot was saved: the steps that began at the same view now began at the saved one. */
export function adopted({ past, future }: History, original: PlotDoc | undefined, saved: PlotDoc): History {
  const adopt = (step: Shown): Shown =>
    same(step.original, original)
      ? { plot: { ...step.plot, saved: saved.saved, title: step.plot.title === original?.title ? saved.title : step.plot.title }, original: saved }
      : step;
  return { past: past.map(adopt), future: future.map(adopt) };
}

/** The plots left, with this one if it was changed. */
export function kept(left: Shown[], shown: Shown): Shown[] {
  if (same(shown.plot, shown.original)) return left;
  return [shown, ...left.filter((other) => !same(other.plot, shown.plot))].slice(0, MOST_LEFT);
}

/** The plots left as a layout keeps them, which may hold anything. */
export function readLeft(value: unknown): Shown[] {
  if (!Array.isArray(value)) return [];
  const read = (step: Partial<Record<keyof Shown, unknown>> | null): Shown[] => {
    const plot = readPlot(step?.plot);
    const original = readPlot(step?.original);
    return plot ? [{ plot, ...(original ? { original } : {}) }] : [];
  };
  return value.flatMap(read).slice(0, MOST_LEFT);
}

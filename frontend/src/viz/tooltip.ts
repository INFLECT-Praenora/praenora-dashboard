// What a mark says when pointed at. The panel shows it as text nodes: never as HTML, since it
// comes from a run.
import type { Tip } from "./compile";
import type { PlotRow } from "./rows";
import type { Cell } from "./table";

export function formatCell(value: Cell | undefined): string {
  if (value === null || value === undefined) return "–";
  if (typeof value !== "number") return String(value);
  const size = Math.abs(value);
  const text =
    size !== 0 && (size < 1e-4 || size >= 1e12) ? value.toExponential(3).replace(/\.?0+e/, "e")
    : Number.isInteger(value) ? String(value)
    : String(Number(size >= 1e4 ? value.toFixed(2) : value.toPrecision(4)));
  return text.replace("-", (_, at: number) => (at === 0 ? "−" : "-"));
}

/** The longest text shown. */
const LONGEST = 160;
const cut = (text: string) => (text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text);

export function tipRows(tip: Tip, row: PlotRow): Array<[string, string]> {
  return tip.flatMap(({ field, label }) => (row[field] === undefined ? [] : [[label, cut(formatCell(row[field]))]]));
}

/** The item whose x is nearest: a line answers the pointer as a whole. */
export function nearest<T extends { x?: number }>(items: T[], x: number): T | undefined {
  let best: T | undefined;
  for (const item of items) {
    if (best === undefined || Math.abs((item.x ?? 0) - x) < Math.abs((best.x ?? 0) - x)) best = item;
  }
  return best;
}

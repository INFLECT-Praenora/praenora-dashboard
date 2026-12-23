// Bins of an axis's values, of round widths; on a log axis, of a round share of a power of ten.
import type { Cell } from "./table";
import { formatCell } from "./tooltip";

/** The number of a value's bin, and the limits and the middle of a bin. */
export interface Bins {
  of: (value: number) => number;
  from: (bin: number) => number;
  to: (bin: number) => number;
  middle: (bin: number) => number;
  text: (bin: number) => Cell | undefined;
}

const LOG_STEPS = [1, 2, 4, 5, 10, 20, 50, 100, 200, 500];

function ends(values: number[]): [number, number] {
  let [low, high] = [Infinity, -Infinity];
  for (const v of values) [low, high] = [Math.min(low, v), Math.max(high, v)];
  return [low, high];
}

function linear(values: number[], count: number): Omit<Bins, "text"> {
  const [low, high] = ends(values);
  const raw = (high - low) / count || Math.abs(low) / 10 || 1;
  const scale = 10 ** Math.floor(Math.log10(raw));
  const width = scale * [1, 2, 5, 10].find((step) => step * scale >= raw * (1 - 1e-9))!;
  // Dividing by a whole number keeps limits such as 0.3 free of rounding errors.
  const parts = Math.round(1 / width);
  const from = width < 1 && Math.abs(1 / width - parts) < 1e-6 ? (bin: number) => bin / parts : (bin: number) => bin * width;
  return { of: (value) => Math.floor(value / width + 1e-9), from, to: (bin) => from(bin + 1), middle: (bin) => (from(bin) + from(bin + 1)) / 2 };
}

function logarithmic(values: number[], count: number): Omit<Bins, "text"> {
  const [low, high] = ends(values).map(Math.log10);
  const raw = (high - low) / count || 0.1;
  const steps = LOG_STEPS.findLast((n) => 1 / n >= raw * (1 - 1e-9)) ?? 1 / Math.ceil(raw);
  const from = (bin: number) => 10 ** (bin / steps);
  return { of: (value) => Math.floor(Math.log10(value) * steps + 1e-9), from, to: (bin) => from(bin + 1), middle: (bin) => 10 ** ((bin + 0.5) / steps) };
}

/** At most `count` bins of the values (one more for their offset); none are needed for as few values, if `spare`. */
export function binsOf(values: number[], count: number, log = false, spare = false): Bins {
  if (spare && new Set(values).size <= count) {
    const same = (value: number) => value;
    return { of: same, from: same, to: same, middle: same, text: () => undefined };
  }
  const bins = (log ? logarithmic : linear)(values, count);
  return { ...bins, text: (bin) => `${formatCell(bins.from(bin))} to ${formatCell(bins.to(bin))}` };
}

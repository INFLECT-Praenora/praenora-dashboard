// Chart and UI tokens: the validated dark categorical palette (dataviz reference instance,
// checked with validate_palette.js --mode dark), status colors, and neutral inks.
import type { EChartsOption } from "echarts";

export const SERIES = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
export const OTHER = "#6b6b6b";
export const STATUS = { good: "#0aac23", warning: "#fbb315", serious: "#f18a59", critical: "#dc3c3d" };
export const INK = { primary: "#efefef", secondary: "#9c9c9c", grid: "#303030", axis: "#474747", surface: "#191919" };

/** A step's color follows the step: its position in the schedule, never its rank. */
export function stepColor(step: string, schedule: string[]): string {
  const i = schedule.indexOf(step);
  return i >= 0 && i < SERIES.length ? SERIES[i] : OTHER;
}

export function fmtNs(ns: number | null | undefined): string {
  if (ns === null || ns === undefined) return "–";
  if (ns < 1e3) return `${ns} ns`;
  if (ns < 1e6) return `${(ns / 1e3).toFixed(1)} µs`;
  if (ns < 1e9) return `${(ns / 1e6).toFixed(2)} ms`;
  return `${(ns / 1e9).toFixed(2)} s`;
}

export const ms = (ns: number) => ns / 1e6;

export function baseOption(): EChartsOption {
  return {
    backgroundColor: "transparent",
    textStyle: { color: INK.secondary, fontFamily: "system-ui, sans-serif", fontSize: 11 },
    grid: { left: 56, right: 16, top: 36, bottom: 40, containLabel: false },
    tooltip: {
      backgroundColor: "#262626",
      borderColor: INK.axis,
      textStyle: { color: INK.primary, fontSize: 11 },
    },
    legend: { top: 4, textStyle: { color: INK.secondary }, itemWidth: 12, itemHeight: 8 },
  };
}

export const axisStyle = {
  axisLine: { lineStyle: { color: INK.axis } },
  axisTick: { lineStyle: { color: INK.axis } },
  axisLabel: { color: INK.secondary },
  splitLine: { lineStyle: { color: INK.grid } },
  nameTextStyle: { color: INK.secondary },
};

export const STATE_COLOR: Record<string, string> = {
  completed: STATUS.good,
  running: "#338ced",
  starting: "#338ced",
  ready: "#338ced",
  stopping: STATUS.warning,
  stopped: STATUS.warning,
  failed: STATUS.critical,
  created: OTHER,
};

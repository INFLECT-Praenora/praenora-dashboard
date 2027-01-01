// Colors of plots: the dashboard's validated dark palette, and the light one for exports. Both are
// the dataviz reference palette, checked with its validate_palette.js on each surface.
import { INK, SERIES } from "../components/theme";
import type { Ramp } from "./doc";

export interface Theme {
  name: "dark" | "light";
  surface: string;
  ink: string;
  muted: string;
  grid: string;
  axis: string;
  /** Categorical colors, in the order they are given out. */
  series: string[];
  /** Ramps for numbers, low to high. */
  ramps: Record<Ramp, string[]>;
}

const VIRIDIS = ["#440154", "#414487", "#2a788e", "#22a884", "#7ad151", "#fde725"];

export const DARK: Theme = {
  name: "dark",
  surface: INK.surface,
  ink: INK.primary,
  muted: INK.secondary,
  grid: INK.grid,
  axis: INK.axis,
  series: SERIES,
  ramps: {
    blue: ["#1757ac", "#257de0", "#519ced", "#84b9f3", "#cce3fd"],
    orange: ["#8f3c12", "#c4531a", "#e76624", "#f29a6e", "#fbd9c7"],
    viridis: VIRIDIS,
    "blue–red": ["#338ced", "#2a5a8f", "#6b6b6b", "#96413f", "#eb6263"],
  },
};

export const LIGHT: Theme = {
  name: "light",
  surface: "#ffffff",
  ink: "#191919",
  muted: "#666666",
  grid: "#e7e7e7",
  axis: "#c2c2c2",
  series: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  ramps: {
    blue: ["#84b9f3", "#519ced", "#257de0", "#1757ac", "#0e3d7e"],
    orange: ["#f8b795", "#f47230", "#cf5316", "#9c3d0e", "#6b2807"],
    viridis: [...VIRIDIS].reverse(),
    "blue–red": ["#257de0", "#8fb9ea", "#c9c9c9", "#f0a3a3", "#ec4647"],
  },
};

/** A plot document's color: `series-1` to `series-8`, `ink`, `muted`, or hexadecimal. */
export function colorOf(color: string, theme: Theme): string {
  const slot = /^series-([1-8])$/.exec(color);
  if (slot) return theme.series[Number(slot[1]) - 1];
  return color === "ink" ? theme.ink : color === "muted" ? theme.muted : color;
}

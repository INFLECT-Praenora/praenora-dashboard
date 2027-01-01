import type { Compiled } from "../compile";
import type { PlotDoc } from "../doc";

/** How often a line or band of a plot has two values at one place: it would go up and down there, between things of several kinds. */
export function zigzags(plot: PlotDoc, { rows }: Pick<Compiled, "rows">): number {
  const seen = new Set<string>();
  let found = 0;
  for (const row of rows) {
    const mark = plot.layers[row.L]?.mark;
    if (mark !== "line" && mark !== "band") continue;
    const at = JSON.stringify([row.L, row.fw, row.fc, row.fr, row.c, row.g, row.x]);
    // The same value again, as of an observation that later messages repeat, is no turn.
    const id = JSON.stringify([at, row.y, row.y2]);
    if (seen.has(at) && !seen.has(id)) found += 1;
    seen.add(at);
    seen.add(id);
  }
  return found;
}

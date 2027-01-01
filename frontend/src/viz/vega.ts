// Vega and Vega-Lite, about 0.8 MB: imported only by `import("./vega")`, when a plot is drawn.
import * as vega from "vega";
import { compile } from "vega-lite";
import type { Compiled } from "./compile";

/** Plots draw what they are given: whatever a specification says, nothing is fetched. */
function closedLoader(): vega.Loader {
  const refuse = () => Promise.reject(new Error("plots load no URLs"));
  return { ...vega.loader(), load: refuse, sanitize: refuse, http: refuse, file: refuse };
}

/** A view of the plot with its data, not run yet. */
export function viewOf({ spec, rows }: Compiled, container?: HTMLElement): vega.View {
  const quiet = vega.logger(vega.Error);
  const runtime = vega.parse(compile(spec, { logger: quiet }).spec);
  const view = new vega.View(runtime, { loader: closedLoader(), logger: quiet, renderer: container ? "canvas" : "none", container, hover: false });
  return view.data("rows", rows);
}

export type View = vega.View;
export type Item = vega.Item & { x?: number; y?: number; datum?: unknown; mark: { marktype: string; items: Item[] } };

// Ready-made plots. A view is plain data: what a table must hold to be offered, and a plot whose
// layers name the streams `$main` and `$observations` and the columns by role. To add one, append it.
import { newLayer, newPlot, type Derivation, type Layer, type LayerStyle, type PlotDoc } from "./doc";
import { COMPARES } from "./layers";
import { columnWith, TICK, type StreamIndex, type Table } from "./table";
import type { Holds, Role } from "./types/spec";

export const GROUPS = [
  "Data", "Forecasts", "Uncertainty", "Error", "Parameters", "Model selection", "Assessment", "States", "Any message",
] as const;

type LayerTemplate = Partial<Layer> & Pick<Layer, "mark"> & { of?: "$main" | "$observations" };

export interface ViewSpec {
  id: string;
  title: string;
  group: (typeof GROUPS)[number];
  /** The question it answers. */
  about: string;
  /** What the main table holds; `null` for a table that no message type describes. */
  holds: Holds | null;
  /** Roles the main table must have, all of `needs` and one of `any`. */
  needs?: Role[];
  any?: Role[];
  /** It compares the messages of several ticks. */
  overTicks?: boolean;
  /** Observations are drawn when the run has them (`used`), or needed. */
  observations?: "used" | "needed";
  layers: LayerTemplate[];
  plot?: Partial<Omit<PlotDoc, "layers">>;
}

const MEMBERS: Role[] = ["candidate", "draw", "quantile"];
const TRAJECTORY = ["@candidate", "@draw", "@series", "@quantile", "@kind", "tick"];
/** Differences are no values of the variable. */
const NO_RESIDUALS = { filters: [{ column: "@kind", notIn: ["residual"] }] };
const ALL = { kind: "all" } as const;
const UPTO = { kind: "upto" } as const;
const PER_VARIABLE = { facet: { wrap: "@variable" }, freeY: true };
const OBSERVED: LayerTemplate = {
  of: "$observations", name: "observed", mark: "point", ticks: UPTO, x: "@time", y: "@shown", shape: "@censoring", style: { color: "ink" },
};
const ISSUE: LayerTemplate = { name: "issue time", mark: "rule", x: "@issued", style: { color: "muted", dash: "dashed" } };
const ZERO = { references: [{ axis: "y" as const, at: 0 }] };
const DIAGONAL = { references: [{ axis: "diagonal" as const }] };

export const VIEWS: ViewSpec[] = [
  {
    id: "observations", title: "Observations over time", group: "Data", holds: "observations",
    about: "What was measured, by series; censored values are drawn at their limit, or in the middle of their interval.",
    layers: [
      { mark: "line", name: "observed", ticks: UPTO, x: "@time", y: "@shown", color: "@series", lines: ["@series"], style: { opacity: 0.5 } },
      { mark: "point", name: "observed", ticks: UPTO, x: "@time", y: "@shown", color: "@series", shape: "@censoring" },
    ],
    plot: PER_VARIABLE,
  },
  {
    id: "trajectories", title: "Forecast trajectories", group: "Forecasts", holds: "predictions", needs: ["time", "value"], observations: "used",
    about: "Every predicted trajectory at the cursor, colored by what it predicts, with the observations known by then.",
    layers: [
      { mark: "line", name: "predicted", x: "@time", y: "@value", color: "@kind", lines: TRAJECTORY, ...NO_RESIDUALS },
      ISSUE,
      OBSERVED,
    ],
    plot: PER_VARIABLE,
  },
  {
    id: "history", title: "Forecasts over ticks", group: "Forecasts", overTicks: true, holds: "predictions", needs: ["time", "value", "issued"], observations: "used",
    about: "How the median forecast moved as data came in, colored by when it was issued.",
    layers: [
      { derive: "center", mark: "line", name: "median forecast", ticks: UPTO, x: "time", y: "median", color: "issued_at", lines: ["tick", "series"] },
      OBSERVED,
    ],
    plot: PER_VARIABLE,
  },
  {
    id: "revisions", title: "Revisions of a forecast", group: "Forecasts", overTicks: true, holds: "predictions", needs: ["time", "value", "issued"],
    about: "The median forecast of the same moment, against when it was issued: flat lines are settled forecasts.",
    layers: [
      { derive: "center", mark: "line", name: "median forecast", ticks: UPTO, x: "issued_at", y: "median", color: "time", lines: ["time", "series"] },
      { derive: "center", mark: "point", name: "median forecast", ticks: UPTO, x: "issued_at", y: "median", color: "time", style: { size: 20 } },
    ],
    plot: PER_VARIABLE,
  },
  {
    id: "intervals", title: "Forecast intervals", group: "Uncertainty", holds: "predictions", needs: ["time", "value"], any: MEMBERS, observations: "used",
    about: "The central intervals of the ensemble at the cursor, its median, and the observations known by then.",
    layers: [
      { derive: "intervals", mark: "band", x: "time", y: "lower", y2: "upper", lines: ["level", "series", "@candidate"] },
      { derive: "center", mark: "line", name: "median", x: "time", y: "median", lines: ["series", "@candidate"] },
      ISSUE,
      OBSERVED,
    ],
    plot: PER_VARIABLE,
  },
  {
    id: "pit", title: "Calibration: ranks (PIT)", group: "Uncertainty", holds: "predictions", needs: ["time", "value"], any: MEMBERS, observations: "needed",
    about: "Where observations fall within the ensemble that forecast them: flat is calibrated, a U is overconfident, a hump too wide.",
    layers: [{ derive: "pit", mark: "bar", ticks: ALL, x: "from", x2: "to", y: "density", color: "@candidate" }],
    plot: { facet: { wrap: "@variable" }, references: [{ axis: "y", at: 1, label: "calibrated" }] },
  },
  {
    id: "coverage", title: "Calibration: coverage", group: "Uncertainty", holds: "predictions", needs: ["time", "value"], any: MEMBERS, observations: "needed",
    about: "The share of observations inside each interval against what it claims: below the diagonal is overconfident.",
    layers: [
      { derive: "coverage", mark: "line", ticks: ALL, x: "level", y: "covered", color: "variable", lines: ["variable", "@candidate"] },
      { derive: "coverage", mark: "point", ticks: ALL, x: "level", y: "covered", color: "variable" },
    ],
    plot: { ...DIAGONAL, x: { min: 0, max: 100 }, y: { min: 0, max: 100 } },
  },
  {
    id: "residuals", title: "Residuals over time", group: "Error", holds: "predictions", needs: ["time", "value"], observations: "needed",
    about: "Observed minus predicted, for every trajectory and issue.",
    layers: [{ derive: "residuals", mark: "point", ticks: ALL, x: "time", y: "residual", color: "phase", style: { size: 20 } }],
    plot: { ...PER_VARIABLE, ...ZERO },
  },
  {
    id: "residual-histogram", title: "Residual distribution", group: "Error", holds: "predictions", needs: ["time", "value"], observations: "needed",
    about: "The spread and the bias of the residuals.",
    layers: [{ derive: "residuals", mark: "histogram", ticks: ALL, x: "residual", color: "phase" }],
    plot: { facet: { wrap: "@variable" }, freeX: true, freeY: true, references: [{ axis: "x", at: 0 }] },
  },
  {
    id: "observed-predicted", title: "Observed against predicted", group: "Error", holds: "predictions", needs: ["time", "value"], observations: "needed",
    about: "Points on the diagonal are perfect predictions.",
    layers: [{ derive: "residuals", mark: "point", ticks: ALL, x: "predicted", y: "observed", color: "phase", style: { size: 20 } }],
    plot: { facet: { wrap: "@variable" }, freeX: true, freeY: true, ...DIAGONAL },
  },
  {
    id: "rms-lead", title: "Error by lead time", group: "Error", holds: "predictions", needs: ["time", "value", "issued"], observations: "needed",
    about: "The RMS error of the ensemble mean against how far ahead of its issue it predicted. A fit had the observation, a forecast did not.",
    layers: [
      { derive: "ensemble", mark: "line", ticks: ALL, x: "lead_time", y: "error", stat: "rms", bins: 12, color: "phase", options: { phase: "all" } },
      { derive: "ensemble", mark: "point", ticks: ALL, x: "lead_time", y: "error", stat: "rms", bins: 12, color: "phase", options: { phase: "all" } },
    ],
    plot: { facet: { wrap: "@variable" }, freeY: true },
  },
  {
    id: "rms-candidate", title: "Error by candidate", group: "Error", holds: "predictions", needs: ["time", "value", "candidate"], observations: "needed",
    about: "The RMS error of each candidate's forecasts (of its fits, when nothing was forecast), best first for each variable.",
    layers: [{ derive: "residuals", mark: "bar", ticks: ALL, x: "residual", y: "candidate", stat: "rms", options: { phase: "either" } }],
    plot: { facet: { wrap: "@variable" }, freeX: true, freeY: true, y: { byValue: true, limit: 25 } },
  },
  {
    id: "parameter-values", title: "Parameter distributions", group: "Parameters", holds: "parameters", needs: ["parameter"],
    about: "The values of each parameter among the candidates at the cursor.",
    layers: [{ mark: "histogram", x: "value", bins: 15 }],
    plot: { facet: { wrap: "@parameter" }, freeX: true },
  },
  {
    id: "parameter-pairs", title: "Parameter pairs", group: "Parameters", holds: "parameters", needs: ["parameter", "candidate"],
    about: "Which parameters trade off against each other, among the candidates at the cursor.",
    layers: [{ derive: "pairs", mark: "point", x: "x", y: "y", color: "@score" }],
    plot: { facet: { column: "parameter_x", row: "parameter_y", limit: 7 }, freeX: true, freeY: true, x: { title: "" }, y: { title: "" } },
  },
  {
    id: "parameter-ticks", title: "Parameters over ticks", group: "Parameters", overTicks: true, holds: "parameters", needs: ["parameter"],
    about: "Whether the candidates' parameters converge.",
    layers: [
      { mark: "point", name: "candidates", ticks: UPTO, x: "tick", y: "value", style: { size: 16, opacity: 0.5 } },
      { mark: "line", name: "median", ticks: UPTO, x: "tick", y: "value", stat: "median", style: { color: "ink" } },
    ],
    plot: { facet: { wrap: "@parameter" }, freeY: true },
  },
  {
    id: "candidate-counts", title: "Candidates over ticks", group: "Model selection", holds: "candidates", needs: ["status"],
    about: "How many candidates there are, by status.",
    layers: [{ mark: "bar", ticks: UPTO, x: "tick", stat: "count", color: "@status" }],
  },
  {
    id: "candidate-map", title: "Fate of each candidate", group: "Model selection", overTicks: true, holds: "candidates", needs: ["status", "candidate"],
    about: "The status of every candidate at every tick.",
    layers: [{ mark: "heatmap", ticks: UPTO, x: "tick", y: "@candidate", color: "@status" }],
    plot: { y: { limit: 60 } },
  },
  {
    id: "candidate-ranking", title: "Ranked candidates", group: "Model selection", holds: "candidates", needs: ["candidate", "score"],
    about: "The candidates at the cursor by their score, best first.",
    layers: [{ mark: "bar", x: "@score", y: "@candidate" }],
    plot: { y: { byValue: true, limit: 30 } },
  },
  {
    id: "scores", title: "Scores", group: "Assessment", holds: "scores", needs: ["metric", "value"],
    about: "The assessment at the cursor: each metric by variable and series.",
    layers: [{ mark: "bar", x: "@value", y: "@variable", color: "@series" }],
    plot: { facet: { wrap: "@metric" }, freeX: true },
  },
  {
    id: "score-ticks", title: "Scores over ticks", group: "Assessment", overTicks: true, holds: "scores", needs: ["metric", "value"],
    about: "Whether the assessment improves: a panel per metric.",
    layers: [
      { mark: "line", ticks: UPTO, x: "tick", y: "@value", color: "@variable", lines: ["@series", "@variable"] },
      { mark: "point", ticks: UPTO, x: "tick", y: "@value", color: "@variable", shape: "@series", style: { size: 30 } },
    ],
    plot: { facet: { wrap: "@metric" }, freeY: true },
  },
  {
    id: "estimates", title: "Estimated states", group: "States", holds: "estimates", needs: ["time", "value"], observations: "used",
    about: "The state estimates so far, by what they are based on, with the observations.",
    layers: [
      { mark: "line", name: "estimated", ticks: UPTO, x: "@time", y: "@value", lines: ["@series"], style: { color: "muted", opacity: 0.5 } },
      { ...OBSERVED, style: { color: "ink", size: 90, filled: false } },
      { mark: "point", ticks: UPTO, x: "@time", y: "@value", color: "@basis", style: { size: 30 } },
    ],
    plot: PER_VARIABLE,
  },
  {
    id: "lines", title: "Values over time", group: "Any message", holds: null, needs: ["time", "value"],
    about: "The message at the cursor, a line for each of its series.",
    layers: [
      { mark: "line", x: "@time", y: "@value", color: "@series", lines: TRAJECTORY },
      { mark: "point", x: "@time", y: "@value", color: "@series", style: { size: 20 } },
    ],
    plot: PER_VARIABLE,
  },
  {
    id: "numbers", title: "Numbers over ticks", group: "Any message", holds: "numbers",
    about: "Every number that the messages carry one of, a panel each.",
    layers: [
      { mark: "line", ticks: UPTO, x: "tick", y: "value" },
      { mark: "point", ticks: UPTO, x: "tick", y: "value", style: { size: 20 } },
    ],
    plot: { facet: { wrap: "field" }, freeY: true },
  },
];

/** A stream with the tables of a few of its messages (`sampleIdx`). */
export interface StreamSample {
  stream: StreamIndex;
  tables: Table[];
}

export interface Offer {
  view: ViewSpec;
  source: string;
  type: string | null;
  table: string;
  observations?: { source: string; type: string | null; table: string };
}

function fits(view: ViewSpec, stream: StreamIndex, table: Table): boolean {
  if (view.overTicks && stream.idx.length < 2) return false;
  const has = (role: Role) => columnWith(table, role) !== undefined;
  return (
    (table.holds ?? null) === view.holds && (view.needs ?? []).every(has) && (view.any === undefined || view.any.some(has))
  );
}

/** The observations that have most of the table's variables, by the samples. */
function observationsFor(table: Table, samples: StreamSample[]): Offer["observations"] {
  const names = (t: Table) => {
    const column = columnWith(t, "variable");
    return new Set(column === undefined ? [] : t.rows.map((row) => row[column]));
  };
  const wanted = names(table);
  let best: { found: NonNullable<Offer["observations"]>; shared: number } | undefined;
  for (const { stream, tables } of samples) {
    const observed = tables.find((t) => t.holds === "observations");
    if (!observed) continue;
    const shared = [...names(observed)].filter((name) => wanted.has(name)).length;
    if (!best || shared > best.shared) best = { found: { source: stream.source, type: stream.type, table: observed.name }, shared };
  }
  return best?.found;
}

/** The views that a run's streams support, in the order of the list. */
export function offers(samples: StreamSample[]): Offer[] {
  return VIEWS.flatMap((view) =>
    samples.flatMap(({ stream, tables }) =>
      tables.filter((table) => fits(view, stream, table)).flatMap((table): Offer[] => {
        const observations = view.observations ? observationsFor(table, samples) : undefined;
        if (view.observations === "needed" && !observations) return [];
        return [{ view, source: stream.source, type: stream.type, table: table.name, observations }];
      }),
    ),
  );
}

/** The id of a view's layer: by it, the layer's color and usual style are found again. */
const idOf = (i: number) => `layer-${i + 1}`;

const viewOf = (plot: PlotDoc) => VIEWS.find((v) => v.id === plot.view);

/** An id that no layer of the plot has, nor one its view came with. */
export function nextId(plot: PlotDoc): string {
  const used = plot.layers.map((layer) => Number(/^layer-(\d+)$/.exec(layer.id)?.[1] ?? 0));
  return idOf(Math.max(viewOf(plot)?.layers.length ?? 0, ...used));
}

const againstOf = ({ source, type }: { source: string; type: string | null }) => ({ against: source, againstType: type ?? undefined });

/** The plot of a view, for the streams it was offered for. */
export function plotOf({ view, source, type, table, observations }: Offer): PlotDoc {
  const layers = view.layers.flatMap(({ of, ...template }, i): Layer[] => {
    const id = idOf(i);
    if (of === "$observations") {
      return observations ? [newLayer({ ...template, ...observations, id, type: observations.type ?? undefined })] : [];
    }
    const against = observations && template.derive && COMPARES.includes(template.derive) ? againstOf(observations) : {};
    return [newLayer({ ...template, id, source, type: type ?? undefined, table, ...against })];
  });
  return newPlot({ ...structuredClone(view.plot ?? {}), view: view.id, title: view.title, layers: structuredClone(layers) });
}

const LAYER_OF: Record<Derivation, Partial<Layer> & Pick<Layer, "mark">> = {
  intervals: { mark: "band", x: "time", y: "lower", y2: "upper", lines: ["level", "series", "@candidate"] },
  center: { mark: "line", x: "time", y: "median", lines: ["series", "@candidate"] },
  residuals: { mark: "point", x: "time", y: "residual", color: "phase", ticks: ALL },
  ensemble: { mark: "point", x: "time", y: "error", color: "phase", ticks: ALL, options: { phase: "all" } },
  pit: { mark: "bar", x: "from", x2: "to", y: "density", color: "@candidate", ticks: ALL },
  coverage: { mark: "line", x: "level", y: "covered", color: "variable", lines: ["variable", "@candidate"], ticks: ALL },
  pairs: { mark: "point", x: "x", y: "y" },
};

/** A first drawing of a table, or of one computed from it. */
export function layerFor({ stream }: StreamSample, table: Table, derive?: Derivation, observations?: { source: string; type: string | null }): Layer {
  const from = { source: stream.source, type: stream.type ?? undefined, table: table.name };
  if (derive) {
    const against = COMPARES.includes(derive) && observations ? againstOf(observations) : {};
    return newLayer({ ...from, derive, ...against, ...structuredClone(LAYER_OF[derive]) });
  }
  const time = columnWith(table, "time");
  const value = columnWith(table, "shown") ?? columnWith(table, "value");
  if (time !== undefined && value !== undefined) {
    const lines = (["candidate", "draw", "series", "variable"] as Role[]).flatMap((role) => columnWith(table, role) ?? []);
    return newLayer({ ...from, mark: "line", x: time, y: value, color: columnWith(table, "series"), lines });
  }
  const number = value ?? table.columns.find((c) => c.type === "number" && c.name !== TICK)?.name;
  if (number !== undefined) return newLayer({ ...from, mark: "point", ticks: UPTO, x: TICK, y: number });
  const category = table.columns.find((c) => c.type === "category")?.name;
  return newLayer({ ...from, mark: "bar", ticks: UPTO, x: category ?? TICK, stat: "count" });
}

/**
 * The messages that stand for their stream: the first that is large enough to have rows, and a late
 * one, since columns such as scores may come later. It moves only as their number doubles.
 */
export function sampleIdx({ idx, bytes }: StreamIndex): number[] {
  if (idx.length === 0) return [];
  const largest = bytes.reduce((a, b) => Math.max(a, b), 0);
  const first = bytes.findIndex((size) => size >= largest / 2);
  const late = 2 ** Math.floor(Math.log2(idx.length)) - 1;
  return [...new Set([Math.min(first, late), Math.max(first, late)])].map((i) => idx[i]);
}

/** The style a layer has when none is chosen: that of the view it came with. */
export function usualStyle(plot: PlotDoc, layer: Layer): LayerStyle {
  return structuredClone(viewOf(plot)?.layers.find((_, i) => idOf(i) === layer.id)?.style ?? {});
}

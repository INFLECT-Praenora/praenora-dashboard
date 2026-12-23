import { describe, expect, it } from "vitest";
import { same } from "../panels/plot/history";
import { zigzags } from "./__fixtures__/lines";
import { DRAWS, message, messagesOf, RUNS, type FixtureRun } from "./__fixtures__/runs";
import { compilePlot } from "./compile";
import { newLayer, newPlot, readPlot, type PlotDoc } from "./doc";
import { layerTables } from "./layers";
import { painted, settingsOf, type Drawing, type Setting } from "./settings";
import { tablesOf, type Message, type StreamIndex } from "./table";
import { DARK } from "./theme";
import { offers, plotOf, type Offer, type StreamSample } from "./views";

const samplesOf = (streams: StreamIndex[], messages: Message[]): StreamSample[] =>
  streams.map((stream) => ({ stream, tables: tablesOf(stream.type, messages.filter((m) => m.source === stream.source).slice(-1)) }));

function drawingOf(plot: PlotDoc, streams: StreamIndex[], messages: Message[], tick = 3): Drawing {
  const by = new Map(messages.map((m) => [m.idx, m]));
  const tables = layerTables(plot, { streams, message: (idx) => by.get(idx) }, tick);
  return { plot, tables, samples: samplesOf(streams, messages), compiled: compilePlot(plot, tables, DARK, { width: 900, height: 500 }) };
}

const ofRun = (run: FixtureRun, plot: PlotDoc) => drawingOf(plot, run.streams.streams, run.messages);
const offered = (run: FixtureRun) => offers(samplesOf(run.streams.streams, run.messages));
const viewOf = (id: string, run: FixtureRun = RUNS.synthetic, source?: string) =>
  plotOf(offered(run).find((o) => o.view.id === id && (!source || o.source === source))!);

const all = (drawing: Drawing): Setting[] => {
  const { shown, look, arrangement } = settingsOf(drawing);
  return [...shown, ...look, ...arrangement];
};
const labels = (plot: PlotDoc, run: FixtureRun = RUNS.synthetic) => all(ofRun(run, plot)).map((s) => s.label);

function setting<K extends Setting["kind"]>(drawing: Drawing, kind: K, label: string): Extract<Setting, { kind: K }> {
  const found = all(drawing).find((s) => s.label === label);
  expect(found, `${label} among ${all(drawing).map((s) => s.label).join(", ")}`).toMatchObject({ kind });
  return found as Extract<Setting, { kind: K }>;
}
const pick = (plot: PlotDoc, label: string, value: string | undefined, run: FixtureRun = RUNS.synthetic) => setting(ofRun(run, plot), "choice", label).set(value);
const panels = (plot: PlotDoc) => new Set(ofRun(RUNS.synthetic, plot).compiled!.rows.flatMap((r) => r.fw?.replace(/ · n = .*/, "") ?? []));

describe("the values shown", () => {
  it("are hidden in every layer, the observations' included, and shown again without a trace", () => {
    const plot = viewOf("intervals");
    const variables = setting(ofRun(RUNS.synthetic, plot), "values", "Variables");
    expect(variables.values).toEqual([{ value: "x", name: "x", on: true }, { value: "y", name: "y", on: true }]);
    const without = variables.toggle("x", false);
    for (const layer of without.layers) expect(layer.filters).toEqual([{ column: "@variable", notIn: ["x"] }]);
    expect(panels(without)).toEqual(new Set(["y"]));
    const again = setting(ofRun(RUNS.synthetic, without), "values", "Variables");
    expect(again.values.map((v) => v.on)).toEqual([false, true]);
    expect(again.toggle("x", true)).toEqual(plot);
  });

  it("keep hiding what the view hides, and list it only for a run that has it", () => {
    const plot = viewOf("trajectories");
    expect(labels(plot)).not.toContain("Kinds of prediction");
    const kinds = ["observation", "residual"].flatMap((prediction_kind) => [0, 1].map((time) => ({ time, value: 1, variable_id: "x", prediction_kind })));
    const messages = [message({ issued_at: 0, predictions: kinds }, { source: "predict.predictions", type: "pmp.prediction-set" })];
    const streams = [{ ...RUNS.synthetic.streams.streams.find((s) => s.source === "predict.predictions")!, idx: [0], ticks: [0], logical_times: [0], bytes: [1] }];
    const list = setting(drawingOf(plot, streams, messages), "values", "Kinds of prediction");
    expect(list.values.map((v) => [v.value, v.on])).toEqual([["observation", true], ["residual", false]]);
    expect(list.all!()).toMatchObject({ layers: [{ filters: [] }, {}, {}] });
    const shown = list.toggle("observation", false);
    expect(shown.layers[0].filters).toEqual([{ column: "@kind", notIn: ["residual", "observation"] }]);
  });

  it("can start from none, for the few wanted of many", () => {
    const plot = viewOf("parameter-values", RUNS.synthetic, "propose.candidates");
    const none = setting(ofRun(RUNS.synthetic, plot), "values", "Parameters").none!();
    const list = setting(ofRun(RUNS.synthetic, none), "values", "Parameters");
    expect(list.values.length).toBeGreaterThan(1);
    expect(list.values.some((v) => v.on)).toBe(false);
    const one = list.toggle(list.values[0].value, true);
    expect(panels(one)).toEqual(new Set([list.values[0].name]));
    expect(setting(ofRun(RUNS.synthetic, one), "values", "Parameters").all!()).toEqual(plot);
  });

  it("can be lifted where a filter leaves nothing, whatever the run has", () => {
    const plot = viewOf("observations");
    for (const layer of plot.layers) layer.filters = [{ column: "@variable", in: ["gone"] }];
    const list = setting(ofRun(RUNS.synthetic, plot), "values", "Variables");
    expect(list.values.map((v) => v.on)).toEqual([false, false]);
    expect(panels(list.all!())).toEqual(new Set(["x", "y"]));
  });

  it("stay on offer while messages load, or a layer is hidden", () => {
    const plot = viewOf("intervals");
    const drawing = ofRun(RUNS.synthetic, plot);
    const empty = { ...drawing, compiled: undefined, tables: drawing.tables.map(() => ({ table: { name: "", label: "", columns: [], rows: [] }, notes: [] })) };
    const variables = setting(empty, "values", "Variables");
    expect(variables.values.map((v) => v.value)).toEqual(["x", "y"]);
    const hidden = { ...plot, layers: plot.layers.map((l, i) => (i === 3 ? { ...l, hidden: true } : l)) };
    const without = setting(ofRun(RUNS.synthetic, hidden), "values", "Variables").toggle("x", false);
    expect(without.layers[3].filters).toEqual([{ column: "@variable", notIn: ["x"] }]);
  });

  it("include forecasts and fits where they have colors", () => {
    const list = setting(ofRun(RUNS.synthetic, viewOf("residuals")), "values", "Forecasts and fits");
    expect(list.values.map((v) => v.name)).toEqual(["fit", "forecast"]);
    expect(new Set(ofRun(RUNS.synthetic, list.toggle("fit", false)).compiled!.rows.filter((r) => r.L === 0).map((r) => r.c))).toEqual(new Set(["forecast"]));
  });
});

describe("what is computed", () => {
  it("has the levels of intervals, with what each takes", () => {
    const levels = setting(ofRun(RUNS.synthetic, viewOf("intervals")), "values", "Intervals");
    expect(levels.values.filter((v) => v.on).map((v) => v.name)).toEqual(["50%", "90%"]);
    expect(levels.values.at(-1)).toMatchObject({ name: "99%", lacks: expect.stringContaining("takes 199 members") });
    const more = levels.toggle(80, true);
    expect(more.layers[0].options).toEqual({ levels: [50, 80, 90] });
  });

  it("sets one ensemble for each candidate alike for intervals and their median", () => {
    const check = setting(ofRun(RUNS.synthetic, viewOf("intervals")), "check", "One ensemble for each candidate");
    expect(check.on).toBe(false);
    const apart = check.set(true);
    expect(apart.layers.map((l) => l.options?.pool)).toEqual([false, false, undefined, undefined]);
    expect(setting(ofRun(RUNS.synthetic, apart), "check", "One ensemble for each candidate").set(false)).toEqual(viewOf("intervals"));
    expect(labels(viewOf("intervals", RUNS.synthetic, "predict.summary"))).not.toContain("One ensemble for each candidate");
  });

  it("chooses forecasts or fits for errors that no color tells apart, never for calibration", () => {
    expect(labels(viewOf("residuals"))).not.toContain("Compare");
    expect(labels(viewOf("pit"))).not.toContain("Compare");
    const compare = setting(ofRun(RUNS.synthetic, viewOf("rms-candidate")), "choice", "Compare");
    expect(compare.value).toBe("either");
    expect(compare.set("fit").layers[0].options).toEqual({ phase: "fit" });
  });

  it("changes the bins of all layers that have them", () => {
    const bins = setting(ofRun(RUNS.synthetic, viewOf("rms-lead")), "number", "Bins");
    expect(bins.value).toBe(12);
    expect(bins.set(6).layers.map((l) => l.bins)).toEqual([6, 6]);
  });
});

describe("the ticks shown", () => {
  const ticks = "From which ticks";

  it("change for the leading messages, not for the observations", () => {
    const upto = pick(viewOf("trajectories"), ticks, "upto");
    expect(upto.layers.map((l) => l.ticks.kind)).toEqual(["upto", "upto", "upto"]);
    expect(pick(upto, ticks, "cursor").layers.map((l) => l.ticks.kind)).toEqual(["cursor", "cursor", "upto"]);
  });

  it("never join several forecasts in one line", () => {
    for (const id of ["intervals", "trajectories"]) {
      const { compiled } = ofRun(RUNS.synthetic, pick(viewOf(id), ticks, "upto"));
      const lines = new Map<string, Set<number>>();
      for (const row of compiled!.rows) if (row.g && row.t !== undefined) lines.set(row.g, (lines.get(row.g) ?? new Set()).add(row.t));
      expect([...lines.values()].every((of) => of.size === 1), id).toBe(true);
      expect(new Set(compiled!.rows.flatMap((r) => r.t ?? [])).size).toBeGreaterThan(1);
    }
    const own = newPlot({ layers: [newLayer({ source: "predict.predictions", type: "pmp.prediction-set", table: "predictions", mark: "line", x: "time", y: "value", lines: ["draw"] })] });
    expect(pick(own, ticks, "all").layers[0].lines).toEqual(["draw", "tick"]);
  });

  it("go back to where they were for lines that go on from message to message", () => {
    for (const [id, run] of [["observations", RUNS.synthetic], ["estimates", RUNS.estimatePredict], ["observations", RUNS.estimatePredict]] as const) {
      const plot = viewOf(id, run);
      expect(pick(pick(plot, ticks, "cursor", run), ticks, "upto", run), id).toEqual(plot);
    }
  });

  it("are not offered where bars would cover each other", () => {
    expect(labels(viewOf("scores"))).not.toContain(ticks);
    expect(labels(viewOf("candidate-counts"))).toContain(ticks);
  });

  it("name a scope that was chosen elsewhere", () => {
    const plot = viewOf("pit");
    plot.layers[0].ticks = { kind: "last", n: 5 };
    const choice = setting(ofRun(RUNS.synthetic, plot), "choice", ticks);
    expect(choice.options.find((o) => o.value === choice.value)?.label).toBe("the last 5 messages");
  });
});

describe("the arrangement", () => {
  it("splits panels by role, so that every layer goes to its own", () => {
    const plot = viewOf("intervals");
    const none = pick(plot, "A panel for each", undefined);
    expect(none.facet).toEqual({});
    expect(pick(none, "A panel for each", "@variable")).toEqual(plot);
    expect(labels(viewOf("parameter-pairs"))).not.toContain("A panel for each");
  });

  it("part the lines of what shares a panel then", () => {
    for (const id of ["trajectories", "observations", "score-ticks", "numbers", "intervals", "revisions"]) {
      const one = pick(viewOf(id), "A panel for each", undefined);
      expect(zigzags(one, ofRun(RUNS.synthetic, one).compiled!), id).toBe(0);
    }
    // Also where nobody thought of it.
    const own = newPlot({ facet: { wrap: "@variable" }, layers: [newLayer({ source: "predict.predictions", type: "pmp.prediction-set", table: "predictions", mark: "line", x: "@time", y: "@value", lines: ["@draw", "@candidate"] })] });
    expect(pick(own, "A panel for each", undefined).layers[0].lines).toEqual(["@draw", "@candidate", "@variable"]);
  });

  it("colors the leading messages, and not the rules or the observations", () => {
    const plot = viewOf("trajectories");
    const choice = setting(ofRun(RUNS.synthetic, plot), "choice", "Color by");
    expect(choice.value).toBe("@kind");
    const series = choice.set("@candidate");
    expect(series.layers.map((l) => l.color)).toEqual(["@candidate", undefined, undefined]);
    expect(pick(pick(series, "Color by", undefined), "Color by", "@kind")).toEqual(plot);
  });

  it("colors intervals and their median alike", () => {
    const predictions = ["a", "b"].flatMap((series_id) => [0, 1, 2, 3].flatMap((draw) => [0, 1].map((time) => ({ time, value: draw, draw, series_id, prediction_kind: "observation" }))));
    const messages = [message({ issued_at: 0, predictions }, { source: "predict.predictions", type: "pmp.prediction-set" })];
    const streams = [{ source: "predict.predictions", type: "pmp.prediction-set", type_version: "1", idx: [0], ticks: [0], logical_times: [0], bytes: [1] }];
    const choice = setting(drawingOf(viewOf("intervals"), streams, messages, 0), "choice", "Color by");
    expect(choice.set("@series").layers.map((l) => l.color)).toEqual(["@series", "@series", undefined, undefined]);
  });

  it("offers no color that would split a statistic or a line, or that has no colors enough", () => {
    const options = (id: string) => setting(ofRun(RUNS.synthetic, viewOf(id)), "choice", "Color by").options.map((o) => o.value);
    expect(options("rms-lead")).not.toContain("time");
    expect(options("trajectories")).not.toContain("time");
    expect(options("trajectories")).not.toContain("@value");
    expect(options("trajectories")).not.toContain("@candidate"); // more than 8
    expect(options("residuals")).toContain("lead_time");
  });

  it("lets the axes be chosen only where no view chose them", () => {
    expect(labels(viewOf("observations"))).not.toContain("Across (X)");
    const own = newPlot({ layers: ["line", "point"].map((mark) => newLayer({ source: "inputs.observations", type: "pmp.observation-batch", table: "observations", mark: mark as "line", x: "@time", y: "@value" })) });
    expect(pick(own, "Up (Y)", "weight").layers.map((l) => l.y)).toEqual(["weight", "weight"]);
  });

  it("offers one range for all panels on the axes that have numbers", () => {
    expect(labels(viewOf("rms-candidate"))).toContain("Same X range in every panel");
    expect(labels(viewOf("rms-candidate"))).not.toContain("Same Y range in every panel");
    const check = setting(ofRun(RUNS.synthetic, viewOf("intervals")), "check", "Same Y range in every panel");
    expect(check.on).toBe(false);
    expect(check.set(true).freeY).toBe(false);
  });
});

describe("the look of layers", () => {
  it("has a row for each layer, named apart, with what it is drawn with", () => {
    const { rows } = settingsOf(ofRun(RUNS.synthetic, viewOf("intervals")));
    expect(rows.map((r) => r.name)).toEqual(["intervals of the ensemble (bands)", "median (lines)", "issue time (reference line)", "observed (points)"]);
    expect(rows[1]).toMatchObject({ width: 2, hidden: false, color: expect.stringMatching(/^#/) });
    expect(rows[3]).toMatchObject({ size: 45, color: DARK.ink });
  });

  it("colors all layers of one name, as they share a color", () => {
    const plot = viewOf("numbers");
    const red = painted(plot, plot.layers[0].id, "#ff0000");
    expect(red.layers.map((l) => l.style.color)).toEqual(["#ff0000", "#ff0000"]);
    expect(painted(viewOf("intervals"), "layer-4", "#ff0000").layers.map((l) => l.style.color)).toEqual([undefined, undefined, "muted", "#ff0000"]);
  });

  it("names the categories that have colors", () => {
    const { colors } = settingsOf(ofRun(RUNS.estimatePredict, viewOf("observations", RUNS.estimatePredict)));
    expect(colors.map((c) => c.name)).toEqual(["S01", "S02"]);
  });
});

describe("every setting of every view", () => {
  const cases = Object.entries({ ...RUNS, draws: DRAWS }).flatMap(([name, run]) => offered(run).map((offer: Offer) => ({ name: `${name}: ${offer.view.title} of ${offer.source}`, run, offer })));
  const drawn = ({ compiled }: Drawing) => JSON.stringify([compiled!.rows, compiled!.spec]);
  /** The plots after each choice that a setting offers, but for the one that is made already. */
  const tried = (s: Setting): Array<[string, PlotDoc]> => {
    if (s.kind === "choice") {
      const none: Array<[string, PlotDoc]> = s.none === undefined || s.value === undefined ? [] : [["none", s.set(undefined)]];
      return [...none, ...s.options.filter((o) => o.value !== s.value).map((o): [string, PlotDoc] => [o.value, s.set(o.value)])];
    }
    if (s.kind === "check") return s.lacks && !s.on ? [] : [["the other", s.set(!s.on)]];
    if (s.kind === "number") return [["the least", s.set(s.min)]];
    return [...s.values.filter((v) => !v.lacks).slice(0, 3).map((v): [string, PlotDoc] => [v.name, s.toggle(v.value, !v.on)]), ...(s.none ? [["none", s.none()] as [string, PlotDoc]] : [])];
  };
  /** Choices that can leave a drawing as it is: another way to say it, or ticks that hold no more. */
  const idle = (label: string, value: string) => label === "From which ticks" || (label === "Kind of prediction" && value !== "none") || label === "Compare" || label === "Bins";

  it.each(cases)("$name", ({ run, offer }) => {
    const plot = plotOf(offer);
    const drawing = ofRun(run, plot);
    expect(zigzags(plot, drawing.compiled!)).toBe(0);
    const settings = all(drawing);
    expect(settings.length).toBeGreaterThan(0);
    for (const s of settings) {
      for (const [value, next] of tried(s)) {
        const what = `${s.label}: ${value}`;
        expect(readPlot(next), what).toEqual(next);
        const after = ofRun(run, next);
        expect(zigzags(next, after.compiled!), what).toBe(0);
        if (!idle(s.label, value)) expect(drawn(after) !== drawn(drawing), `${what} changes the drawing`).toBe(true);
        // It is still there to be taken back, and then nothing is left of it.
        const now = all({ ...after, original: plot }).find((other) => other.label === s.label);
        expect(now, `${what} can be taken back`).toBeDefined();
        const back = now!.kind === "choice" && s.kind === "choice" ? now!.set(s.value)
          : now!.kind === "check" && s.kind === "check" ? now!.set(s.on)
          : now!.kind === "number" && s.kind === "number" ? now!.set(s.value)
          : now!.kind === "values" && s.kind === "values"
            ? (value === "none" ? now!.all!() : now!.toggle(s.values.find((v) => v.name === value)!.value, s.values.find((v) => v.name === value)!.on))
            : next;
        expect(same(back, plot), `${what}, taken back`).toBe(true);
      }
    }
  });

  it("has nothing to say for a plot of nothing", () => {
    expect(settingsOf({ plot: newPlot(), tables: [], samples: [] })).toEqual({ shown: [], look: [], arrangement: [], rows: [], colors: [] });
    expect(messagesOf(RUNS.synthetic, "predict.predictions").length).toBeGreaterThan(0);
  });
});

describe("what a choice leaves as it is", () => {
  it("is the usual: the document says only what differs from it", () => {
    const levels = (plot: PlotDoc, run = RUNS.synthetic) => setting(ofRun(run, plot), "values", "Intervals");
    const plot = viewOf("intervals");
    expect(levels(levels(plot).toggle(50, false)).toggle(50, true)).toEqual(plot);
    const given = viewOf("intervals", RUNS.synthetic, "predict.summary");
    const first = levels(given).values[0].value;
    expect(levels(levels(given).toggle(first, false)).toggle(first, true)).toEqual(given);
    const errors = viewOf("rms-candidate");
    expect(pick(errors, "Compare", "all").layers[0].options).toBeUndefined(); // the usual for residuals
    const pairs = viewOf("parameter-pairs");
    const paired = (p: PlotDoc) => setting(ofRun(RUNS.synthetic, p), "number", "Parameters paired");
    expect(paired(paired(pairs).set(2)).set(4)).toEqual(pairs);
  });

  it("keeps the view's own filter through none and all", () => {
    const plot = viewOf("trajectories");
    const rows = ["observation", "state"].flatMap((prediction_kind) => [0, 1].map((time) => ({ time, value: 1, variable_id: "x", prediction_kind })));
    const messages = [message({ issued_at: 0, predictions: rows }, { source: "predict.predictions", type: "pmp.prediction-set" })];
    const streams = [{ ...DRAWS.streams.streams[0], idx: [0], ticks: [0], logical_times: [0], bytes: [1] }];
    const kinds = (p: PlotDoc) => setting(drawingOf(p, streams, messages, 0), "values", "Kinds of prediction");
    const none = kinds(plot).none!();
    expect(kinds(none).values.some((v) => v.on)).toBe(false);
    const one = kinds(none).toggle("state", true);
    expect(kinds(one).values.filter((v) => v.on).map((v) => v.value)).toEqual(["state"]);
    expect(kinds(none).all!()).toEqual(plot); // residuals that come later stay out
  });
});

describe("what a setting is about", () => {
  it("is shown for a layer as long as one of them shows it", () => {
    const plot = viewOf("intervals");
    plot.layers[0].filters = [{ column: "@variable", notIn: ["x"] }];
    expect(setting(ofRun(RUNS.synthetic, plot), "values", "Variables").values[0].on).toBe(true);
  });

  it("reaches layers whose table lacks the column for now", () => {
    const plot = viewOf("trajectories");
    const list = setting(ofRun(DRAWS, pick(plot, "Color by", "@candidate", DRAWS)), "values", "Candidates");
    for (const layer of list.toggle("a", false).layers) expect(layer.filters).toContainEqual({ column: "@candidate", notIn: ["a"] });
  });

  it("is nothing that would do nothing: no candidates for ranks taken over all of them, no parameters for pairs", () => {
    const pit = viewOf("pit", DRAWS);
    expect(labels(pit, DRAWS)).not.toContain("Candidates");
    expect(all(ofRun(DRAWS, pit)).some((s) => s.label === "Color by" && s.kind === "choice" && s.value === "@candidate")).toBe(false);
    const apart = setting(ofRun(DRAWS, pit), "check", "One ensemble for each candidate").set(true);
    expect(labels(apart, DRAWS)).toContain("Candidates");
    // Without one of them, its panels would be empty.
    expect(settingsOf(ofRun(RUNS.synthetic, viewOf("parameter-pairs"))).shown.map((s) => s.label)).toEqual(["From which ticks", "Parameters paired"]);
  });

  it("does not take a color away that was chosen for a layer beside a column's", () => {
    const run = RUNS.estimatePredict;
    const plot = viewOf("estimates", run);
    const colored = plot.layers.findIndex((l) => l.color === "@basis");
    const next = pick(plot, "Color by", undefined, run);
    expect(next.layers.map((l) => l.color)).toEqual(plot.layers.map(() => undefined));
    const again = setting({ ...ofRun(run, next), original: plot }, "choice", "Color by").set("@basis");
    expect(again.layers.flatMap((l, i) => (l.color ? [i] : []))).toEqual([colored]);
  });

  it("offers no numbers as the color of a statistic", () => {
    const options = setting(ofRun(RUNS.synthetic, viewOf("rms-lead")), "choice", "Color by").options.map((o) => o.value);
    expect(options).toContain("phase");
    for (const number of ["time", "lead_time", "observed", "error"]) expect(options).not.toContain(number);
  });

  it("offers the color of the view though this run has but one value of it", () => {
    const plot = viewOf("observations");
    const none = pick(plot, "Color by", undefined);
    expect(setting({ ...ofRun(RUNS.synthetic, none), original: plot }, "choice", "Color by").set("@series")).toEqual(plot);
  });

  it("offers a kind of prediction that the run has not, once it is chosen", () => {
    const plot = viewOf("intervals", DRAWS);
    expect(labels(plot, DRAWS)).not.toContain("Kind of prediction");
    for (const layer of plot.layers) if (layer.derive) layer.options = { kind: "state" };
    const kind = setting(ofRun(DRAWS, plot), "choice", "Kind of prediction");
    expect(kind.value).toBe("state");
    expect(kind.set(undefined)).toEqual(viewOf("intervals", DRAWS));
  });

  it("offers bins for a statistic over a number, whether it has them or not", () => {
    const plot = viewOf("rms-lead");
    const none = setting(ofRun(RUNS.synthetic, plot), "number", "Bins").set(undefined);
    expect(none.layers.map((l) => l.bins)).toEqual([undefined, undefined]);
    expect(setting(ofRun(RUNS.synthetic, none), "number", "Bins")).toMatchObject({ value: undefined, placeholder: "none" });
    expect(setting(ofRun(RUNS.synthetic, none), "number", "Bins").set(12)).toEqual(plot);
  });

  it("goes by the forecast that is drawn, not by the messages looked at", () => {
    // 40 members in the latest message, 10 at the cursor.
    const at = (tick: number, members: number) => message({ issued_at: tick, predictions: Array.from({ length: members }, (_, draw) => [0, 1].map((h) => ({ time: tick + h, value: draw, draw, variable_id: "x", prediction_kind: "observation" }))).flat() },
      { idx: tick, tick, source: "predict.predictions", type: "pmp.prediction-set" });
    const streams = [{ ...DRAWS.streams.streams[0], idx: [0, 1], ticks: [0, 1], logical_times: [0, 1], bytes: [1, 1] }];
    const levels = setting(drawingOf(viewOf("intervals", DRAWS), streams, [at(0, 10), at(1, 40)], 0), "values", "Intervals");
    expect(levels.values.find((v) => v.value === 90)?.lacks).toBe("takes 19 members, there are 10");
  });
});

describe("the axes of a plot that no view made", () => {
  const own = (fields: Partial<Parameters<typeof newLayer>[0]>) =>
    newPlot({ layers: [newLayer({ source: "inputs.observations", type: "pmp.observation-batch", table: "observations", ticks: { kind: "all" }, mark: "bar", ...fields })] });
  const axis = (plot: PlotDoc, label: string) => setting(ofRun(RUNS.synthetic, plot), "choice", label);

  it("offer numbers only for what a bar's length or a statistic needs", () => {
    const bars = own({ x: "@shown", y: "@series", stat: "mean" });
    const [across, up] = [axis(bars, "Across (X)"), axis(bars, "Up (Y)")];
    expect(across.options.map((o) => o.value)).toContain("@shown");
    expect(across.options.map((o) => o.value)).not.toContain("@variable");
    expect(up.options.map((o) => o.value)).toContain("@variable");
    for (const { value } of across.options) expect(ofRun(RUNS.synthetic, across.set(value)).compiled!.notes.join(" ")).not.toMatch(/holds no numbers|nothing to take/);
  });

  it("tell columns of one name apart", () => {
    const { options } = axis(own({ mark: "point", x: "@time", y: "@shown" }), "Up (Y)");
    expect(new Set(options.map((o) => o.label)).size).toBe(options.length);
    expect(options.filter((o) => o.label.startsWith("value")).map((o) => o.label)).toEqual(["value", "value (shown)"]);
  });
});

describe("the words for columns", () => {
  const options = (plot: PlotDoc, label: string) => setting(ofRun(RUNS.synthetic, plot), "choice", label);

  it("are those of their roles, where a type gave no others", () => {
    expect(options(viewOf("trajectories"), "A panel for each").options).toContainEqual({ value: "@variable", label: "variable" });
  });

  it("do not name a color that the messages have no column for", () => {
    const plot = viewOf("pit", RUNS.synthetic, "predict.summary");
    expect(plot.layers[0].color).toBe("@candidate");
    const color = all(ofRun(RUNS.synthetic, plot)).find((s) => s.label === "Color by");
    expect(color === undefined || (color.kind === "choice" && color.value === undefined)).toBe(true);
    const own = viewOf("trajectories");
    const none = { ...own, layers: own.layers.map((l, i) => (i === 0 ? { ...l, color: "no such" } : l)) };
    const offered = options(none, "Color by");
    expect(offered.value).toBeUndefined();
    expect(offered.set("@series").layers[0].color).toBe("@series");
  });
});

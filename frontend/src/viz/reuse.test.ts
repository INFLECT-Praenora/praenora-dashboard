import { describe, expect, it } from "vitest";
import { message, RUNS, type FixtureRun } from "./__fixtures__/runs";
import { newLayer, newPlot, type Layer, type PlotDoc } from "./doc";
import { layerTables } from "./layers";
import { awaited, lacking, ofThisRun, reused } from "./reuse";
import { tablesOf, type Message } from "./table";
import { offers, plotOf, type StreamSample } from "./views";

type Kind = "p" | "o" | "c";
const TYPES = { p: "pmp.prediction-set", o: "pmp.observation-batch", c: "pmp.candidate-set" };

function sample(source: string, kind: Kind, fields: { variables?: string[]; data?: unknown; type?: string | null } = {}): StreamSample {
  const rows = (fields.variables ?? ["x"]).flatMap((variable_id) => [0, 1].map((time) => ({ time, value: 1, variable_id, "x-candidate": "a", prediction_kind: "observation" })));
  const type = fields.type === undefined ? TYPES[kind] : fields.type;
  const data = fields.data ?? (kind === "p" ? { issued_at: 0, predictions: rows } : kind === "o" ? { observations: rows } : { candidates: [{ id: "a", status: "ok" }] });
  const stream = { source, type, type_version: "1", idx: [0], ticks: [0], logical_times: [0], bytes: [1] };
  return { stream, tables: tablesOf(type, [message(data, { source, type }) as Message]) };
}
const layer = (source: string, kind: Kind, fields: Partial<Layer> = {}) =>
  newLayer({ source, type: TYPES[kind], table: { p: "predictions", o: "observations", c: "candidates" }[kind], mark: "point", x: "@time", y: "@value", ...fields });
const plotFor = (...layers: Layer[]) => newPlot({ title: "mine", layers });
/** What each layer is drawn from, for each way to use the plot. */
const ways = (plot: PlotDoc, samples: StreamSample[]) =>
  reused(plot, samples).map((way) => [way.name, ...way.plot.layers.map((l) => (l.against ? `${l.source} against ${l.against}` : l.source))]);

describe("a saved plot in another run", () => {
  it("draws the streams of the same type, whatever their names", () => {
    const plot = plotFor(layer("a.p", "p", { filters: [{ column: "@variable", notIn: ["y"] }], style: { color: "ink" } }), layer("a.o", "o"));
    const [way] = reused(plot, [sample("in.data", "o"), sample("model.out", "p")]);
    expect(way.name).toBe("model.out");
    expect(way.plot.layers.map((l) => l.source)).toEqual(["model.out", "in.data"]);
    expect(way.plot.layers[0]).toMatchObject({ id: plot.layers[0].id, filters: [{ column: "@variable", notIn: ["y"] }], style: { color: "ink" } });
    expect(plot.layers[0].source).toBe("a.p");
  });

  it("can be used once for each stream of its type, its own first", () => {
    expect(ways(plotFor(layer("b.p", "p")), [sample("a.p", "p"), sample("b.p", "p")])).toEqual([["b.p", "b.p"], ["a.p", "a.p"]]);
  });

  it("compares with the observations that go with the predictions", () => {
    const plot = plotFor(layer("a.p", "p", { derive: "residuals", against: "a.o", againstType: TYPES.o, x: "time", y: "residual" }));
    const run = [sample("a.p", "p"), sample("a.o", "o"), sample("b.p", "p"), sample("b.o", "o")];
    expect(ways(plot, run)).toEqual([["a.p with a.o", "a.p against a.o"], ["b.p with b.o", "b.p against b.o"]]);
    const other = [sample("m.p", "p", { variables: ["y"] }), sample("k.o", "o"), sample("l.o", "o", { variables: ["y"] })];
    expect(ways(plot, other)).toEqual([["m.p with l.o", "m.p against l.o"]]);
  });

  it("needs what it is about and what it is compared with, and says what is lacking", () => {
    const plot = plotFor(layer("a.p", "p", { derive: "residuals", against: "a.o", againstType: TYPES.o }));
    expect(reused(plot, [sample("a.p", "p")])).toEqual([]);
    expect(lacking(plot, [sample("a.p", "p")])).toBe("needs messages of pmp.observation-batch");
    expect(lacking(plot, [sample("a.o", "o")])).toBe("needs messages of pmp.prediction-set");
    expect(lacking(plot, [sample("a.p", "p"), sample("a.o", "o")])).toBeUndefined();
  });

  it("does without a layer that only adds to it, and draws nothing else in its place", () => {
    const plot = plotFor(layer("a.p", "p"), layer("a.o", "o"));
    const [way] = reused(plot, [sample("b.p", "p")]);
    expect(way.plot.layers.map((l) => l.source)).toEqual(["b.p", "a.o"]);
    const [, second] = layerTables(way.plot, { streams: [sample("b.p", "p").stream], message: () => undefined }, 0);
    expect(second.notes).toEqual(["This run has no messages of a.o."]);
  });

  it("never draws one stream as two", () => {
    const plot = plotFor(layer("a.p", "p"), layer("b.p", "p"));
    expect(ways(plot, [sample("a.p", "p"), sample("b.p", "p")])).toEqual([["a.p with b.p", "a.p", "b.p"], ["b.p with a.p", "b.p", "a.p"]]);
    expect(ways(plot, [sample("c.p", "p")])).toEqual([]);
    expect(lacking(plot, [sample("c.p", "p")])).toBe("needs 2 streams of pmp.prediction-set, there is 1");
  });

  it("takes a source whose type one of its layers says to have it in all", () => {
    const plot = plotFor(layer("a.p", "p", { type: undefined }), layer("a.p", "p"));
    expect(ways(plot, [sample("m.p", "p")])).toEqual([["m.p", "m.p", "m.p"]]);
  });

  it("goes by names where a type is not known, and never by a name of another type", () => {
    const plot = plotFor(layer("a.p", "p", { type: undefined }));
    expect(ways(plot, [sample("a.p", "p", { type: null, data: { predictions: [{ time: 0, value: 1 }] } })])).toEqual([["a.p", "a.p"]]);
    expect(lacking(plot, [sample("b.p", "p")])).toBe("needs messages of a.p");
    expect(ways(plotFor(layer("a.p", "p")), [sample("a.p", "o")])).toEqual([]);
  });

  it("needs the table and the columns that it draws", () => {
    expect(lacking(plotFor(layer("a.c", "c", { mark: "bar", x: "@score", y: "@candidate" })), [sample("a.c", "c")])).toBe("needs a score in the messages of pmp.candidate-set");
    expect(lacking(plotFor(layer("a.p", "p", { table: "gone" })), [sample("a.p", "p")])).toBe("needs the table gone in the messages of pmp.prediction-set");
    expect(lacking(plotFor(layer("a.p", "p", { derive: "pairs", x: "x", y: "y" })), [sample("a.p", "p")])).toBe("needs a parameter in the messages of pmp.prediction-set");
  });

  it("needs an ensemble for its intervals and its calibration", () => {
    const single = sample("a.p", "p", { data: { predictions: [0, 1].map((time) => ({ time, value: 1 })) } });
    const intervals = plotFor(layer("a.p", "p", { derive: "intervals", mark: "band", x: "time", y: "lower", y2: "upper" }));
    expect(reused(intervals, [single])).toEqual([]);
    expect(lacking(intervals, [single])).toBe("needs a candidate, draw or quantile in the messages of pmp.prediction-set");
    expect(lacking(intervals, [sample("a.p", "p")])).toBeUndefined();
    const errors = plotFor(layer("a.p", "p", { derive: "residuals", against: "a.o", againstType: TYPES.o }));
    expect(lacking(errors, [single, sample("a.o", "o")])).toBeUndefined();
  });

  it("draws nothing for an optional layer whose source is another's now", () => {
    // Made with predictions a.x and candidates b.y; here, b.y gives the predictions, and nothing the candidates.
    const plot = plotFor(layer("a.x", "p"), layer("b.y", "c", { x: "@score" }));
    const [way] = reused(plot, [sample("b.y", "p")]);
    expect(way.plot.layers.map((l) => [l.source, l.type])).toEqual([["b.y", TYPES.p], ["b.y", TYPES.c]]);
    const streams = [sample("b.y", "p").stream];
    const [, second] = layerTables(way.plot, { streams, message: () => message({ candidates: [{ id: "a" }] }) }, 0);
    expect(second.table.rows).toEqual([]);
    // From there, it can be used again in the run it was made in.
    const back = reused(way.plot, [sample("a.x", "p"), sample("b.y", "c")])[0];
    expect(back.plot.layers.map((l) => l.source)).toEqual(["a.x", "b.y"]);
  });

  it("waits for the messages of the types it has, and for no others", () => {
    const plot = plotFor(layer("a.p", "p", { derive: "residuals", against: "a.o", againstType: TYPES.o }));
    const [p, o, c] = [sample("m.p", "p"), sample("m.o", "o"), sample("m.c", "c")];
    const streams = [p, o, c].map((s) => s.stream);
    expect(awaited(plot, streams, [p, c])).toEqual(["m.o"]);
    expect(awaited(plot, streams, [p, o])).toEqual([]);
    expect(awaited(plot, [p.stream, { ...o.stream, idx: [] }], [p])).toEqual([]); // it has nothing to wait for
    const named = plotFor(layer("m.c", "c", { type: undefined }));
    expect(awaited(named, streams, [])).toEqual(["m.c"]);
  });

  it("asks nothing for hidden layers", () => {
    const plot = plotFor(layer("a.c", "c", { hidden: true }), layer("a.p", "p"));
    expect(ways(plot, [sample("m.p", "p")])).toEqual([["m.p", "a.c", "m.p"]]);
  });

  it("is what it was in the run it was made in, for every view", () => {
    for (const run of Object.values(RUNS) as FixtureRun[]) {
      const samples = run.streams.streams.map((stream) => ({ stream, tables: tablesOf(stream.type, run.messages.filter((m) => m.source === stream.source).slice(-1)) }));
      for (const offer of offers(samples)) {
        const plot = plotOf(offer);
        expect(lacking(plot, samples), `${offer.view.id} of ${offer.source}`).toBeUndefined();
        expect(reused(plot, samples)[0].plot).toEqual(plot);
      }
    }
  });

  it("carries what was chosen in one run only, which it can tell", () => {
    expect(ofThisRun(plotFor(layer("a.p", "p")))).toEqual([]);
    expect(ofThisRun(plotFor(layer("a.p", "p", { filters: [{ column: "@kind", notIn: ["residual"] }, { column: "@variable", notIn: ["x"] }], ticks: { kind: "ticks", expr: "0" } })), plotFor(layer("a.p", "p", { filters: [{ column: "@kind", notIn: ["residual"] }] })))).toEqual(["values left out", "ticks chosen"]);
  });

  it("does not report the ticks that its view had", () => {
    const at = (expr: string) => plotFor(layer("a.p", "p", { ticks: { kind: "ticks", expr } }));
    expect(ofThisRun(at("0"), at("0"))).toEqual([]);
    expect(ofThisRun(at("1"), at("0"))).toEqual(["ticks chosen"]);
  });
});

import { describe, expect, it } from "vitest";
import { zigzags } from "./__fixtures__/lines";
import { DRAWS, message, RUNS, type FixtureRun } from "./__fixtures__/runs";
import { compilePlot, type Compiled } from "./compile";
import { readPlot, type PlotDoc } from "./doc";
import { layerTables } from "./layers";
import { numbersOf, questionsFor, type Question } from "./questions";
import { tablesOf, type Table } from "./table";
import { DARK } from "./theme";
import type { StreamSample } from "./views";

const samplesOf = (run: FixtureRun): StreamSample[] =>
  run.streams.streams.map((stream) => ({ stream, tables: tablesOf(stream.type, run.messages.filter((m) => m.source === stream.source).slice(-2)) }));

function made(run: FixtureRun, plot: PlotDoc, tick = 3): Compiled {
  const by = new Map(run.messages.map((m) => [m.idx, m]));
  return compilePlot(plot, layerTables(plot, { streams: run.streams.streams, message: (idx) => by.get(idx) }, tick), DARK, { width: 900, height: 500 });
}

const find = (source: string, name: string, run = RUNS.synthetic): [StreamSample, Table] => {
  const sample = samplesOf(run).find((s) => s.stream.source === source)!;
  return [sample, sample.tables.find((t) => t.name === name)!];
};
const ids = (questions: Question[]) => questions.map((q) => q.id);
const asked = (questions: Question[], id: string) => questions.find((q) => q.id === id)!;

/** A run of one stream, of a type nobody described unless given. */
function runOf(rows: Array<Record<string, unknown>> | undefined, { type = "my.type", ticks = 2, path = "rows", data = { [path]: rows } as unknown } = {}): FixtureRun {
  const at = [...Array(ticks).keys()];
  return {
    streams: { next: ticks, streams: [{ source: "a.b", type, type_version: "1", idx: at, ticks: at, logical_times: at, bytes: at.map(() => 10) }] },
    messages: at.map((tick) => message(data, { idx: tick, tick, source: "a.b", type })),
  };
}

describe("the numbers to ask about", () => {
  const names = (source: string, table: string) => numbersOf(find(source, table)[1]).map((c) => c.name);

  it("are values and scores, not what tells rows apart", () => {
    expect(names("predict.predictions", "predictions")[0]).toBe("value");
    for (const name of ["time", "tick", "draw", "issued_at"]) expect(names("predict.predictions", "predictions")).not.toContain(name);
    expect(names("inputs.observations", "observations")).not.toContain("window.end");
  });

  it("leave out what repeats for each of a candidate's rows, which would count it several times", () => {
    const [, parameters] = find("propose.candidates", "parameters");
    expect(parameters.columns.some((c) => c.role === "score")).toBe(true);
    expect(numbersOf(parameters).map((c) => c.name)).toEqual(["value"]);
    expect(names("propose.candidates", "candidates")).toContain("x-fitness");
  });

  it("leave out what repeats for each row of a draw, where no candidates are named", () => {
    const predictions = [0, 1, 2].flatMap((draw) => [0, 1].map((time) => ({ time, value: draw + time, draw })));
    const [own] = samplesOf(runOf(undefined, { type: "pmp.prediction-set", data: { predictions, "x-members": [0, 1, 2].map((draw) => ({ draw, "x-fitness": draw })) } }));
    expect(own.tables[0].columns.some((c) => c.role === "score")).toBe(true);
    expect(numbersOf(own.tables[0]).map((c) => c.name)).toEqual(["value"]);
  });
});

describe("the questions of a table", () => {
  it("are about the number chosen, in words", () => {
    const [sample, table] = find("predict.predictions", "predictions");
    const questions = questionsFor(sample, table);
    expect(ids(questions)).toEqual(expect.arrayContaining(["time", "ticks", "spread", "rank"]));
    expect(asked(questions, "time").ask).toBe("How do the predictions change over time?");
    expect(questions.at(-1)!.id).toBe("plain");
  });

  it("ask which is best where the type says which end is good, else which is highest", () => {
    const [sample, table] = find("propose.candidates", "candidates");
    const rank = asked(questionsFor(sample, table, "x-fitness"), "rank");
    expect(rank.ask).toBe("Which candidate has the best fitness?");
    expect(rank.plot.y).toMatchObject({ byValue: true, limit: 30 });
    const rows = Array.from({ length: 40 }, (_, i) => ({ name: `n${i}`, size: i }));
    const run = runOf(rows);
    const [own] = samplesOf(run);
    const highest = asked(questionsFor(own, own.tables[0]), "rank");
    expect(highest.ask).toBe("Which name has the highest size?");
    const drawn = made(run, highest.plot, 1).rows.filter((r) => r.L === 0).map((r) => r.x as number);
    expect([Math.max(...drawn), Math.min(...drawn)]).toEqual([39, 10]);
  });

  it("take the mean where one of the ranked has several rows", () => {
    const run = runOf(["a", "a", "b"].map((name, i) => ({ name, size: i })));
    const [own] = samplesOf(run);
    expect(asked(questionsFor(own, own.tables[0]), "rank").plot.layers[0].stat).toBe("mean");
  });

  it("count by categories that have colors enough", () => {
    const few = samplesOf(runOf(Array.from({ length: 6 }, (_, i) => ({ state: `s${i % 3}` }))))[0];
    expect(ids(questionsFor(few, few.tables[0]))).toEqual(["count", "plain"]);
    const many = samplesOf(runOf(Array.from({ length: 12 }, (_, i) => ({ state: `s${i}` }))))[0];
    expect(ids(questionsFor(many, many.tables[0]))).toEqual(["plain"]);
    const candidates = ["new", "kept", "new"].map((status, i) => ({ id: `c${i}`, group: `g${i % 2}`, status, parameters: { r: i } }));
    const [own] = samplesOf(runOf(candidates, { type: "pmp.candidate-set", path: "candidates" }));
    const table = own.tables.find((t) => t.name === "candidates")!;
    expect(asked(questionsFor(own, table), "count").plot.layers[0]).toMatchObject({ x: "tick", stat: "count", color: "@status", ticks: { kind: "upto" } });
  });

  it("part metrics before variables, as those have scales of their own", () => {
    const [sample, table] = find("assess.assessment", "scores");
    const { ask, plot } = asked(questionsFor(sample, table), "ticks");
    expect(ask).toBe("How do the scores change from tick to tick?");
    expect(plot.title).toBe("Scores over ticks");
    expect(plot.facet.wrap).toBe("@metric");
    expect(plot.layers[0].color).toBe("@variable");
  });

  it("take one kind of prediction, which can be changed, and no quantiles as if they were a sample", () => {
    const rows = ["state", "observation", "residual"].flatMap((prediction_kind) => [0, 1].map((time) => ({ time, value: 1, variable_id: "x", draw: 0, prediction_kind })));
    const [own] = samplesOf(runOf(rows, { type: "pmp.prediction-set", path: "predictions" }));
    const questions = questionsFor(own, own.tables[0]);
    expect(asked(questions, "spread").plot.layers[0].filters).toEqual([{ column: "@kind", in: ["observation"] }]);
    expect(asked(questions, "time").plot.layers[0]).toMatchObject({ color: "@kind", filters: [{ column: "@kind", notIn: ["residual"] }] });
    const [sample, table] = find("predict.summary", "predictions");
    expect(ids(questionsFor(sample, table))).not.toContain("spread");
    expect(ids(questionsFor(sample, table))).not.toContain("rank");
  });

  it("draw a line for each thing that the messages tell apart, known or not", () => {
    // A region is nothing that the dashboard knows of.
    const regions = runOf(["north", "south"].flatMap((region, i) => [0, 1, 2].map((time) => ({ time, value: time + 10 * i, region }))));
    const [own] = samplesOf(regions);
    for (const id of ["time", "plain"]) {
      const { plot } = asked(questionsFor(own, own.tables[0]), id);
      expect(plot.layers[0], id).toMatchObject({ mark: "line", lines: expect.arrayContaining(["region"]) });
      expect(zigzags(plot, made(regions, plot, 1)), id).toBe(0);
    }
    const scores = runOf(Array.from({ length: 10 }, (_, i) => [0, 1].map((time) => ({ time, value: i, metric: "rmse", variable_id: `v${i}` }))).flat());
    const [many] = samplesOf(scores);
    const { plot } = asked(questionsFor(many, many.tables[0]), "time");
    expect(plot.facet.wrap).toBe("@metric");
    expect(zigzags(plot, made(scores, plot, 1))).toBe(0);
  });

  it("draw points where nothing tells the lines apart", () => {
    const run = runOf([0, 1].flatMap((time) => [1, 2, 3].map((value) => ({ time, value }))));
    const [own] = samplesOf(run);
    for (const id of ["time", "plain"]) expect(asked(questionsFor(own, own.tables[0]), id).plot.layers.map((l) => l.mark), id).toEqual(["point"]);
    expect(asked(questionsFor(own, own.tables[0]), "time").about).toContain("point");
  });

  it("follow a number over ticks by its values and their median, of quantiles the middle one", () => {
    const [sample, table] = find("predict.summary", "predictions");
    const { plot } = asked(questionsFor(sample, table), "ticks");
    expect(plot.layers.map((l) => [l.mark, l.stat])).toEqual([["point", undefined], ["line", "median"]]);
    for (const layer of plot.layers) expect(layer.filters).toContainEqual({ column: "@quantile", in: [0.5] });
    const without = [0.1, 0.9].flatMap((quantile) => [0, 1].map((time) => ({ time, value: quantile, quantile, prediction_kind: "quantile" })));
    const [own] = samplesOf(runOf(without, { type: "pmp.prediction-set", path: "predictions" }));
    expect(ids(questionsFor(own, own.tables[0]))).not.toContain("ticks");
  });

  it("do not count what each candidate has once by the rows that repeat it", () => {
    const candidates = ["ok", "ok", "bad"].map((status, i) => ({ id: `c${i}`, status, parameters: { a: i, b: i, c: i } }));
    const [own] = samplesOf(runOf(candidates, { type: "pmp.candidate-set", path: "candidates" }));
    const of = (name: string) => questionsFor(own, own.tables.find((t) => t.name === name)!);
    expect(asked(of("candidates"), "count").ask).toBe("How many candidates are there of each status?");
    expect(ids(of("parameters"))).not.toContain("count");
  });

  it("say what they are taken over: the same as what is drawn", () => {
    const said = (source: string, table: string, id: string) => {
      const { about, plot } = asked(questionsFor(...find(source, table)), id);
      expect(about.includes("at the cursor"), about).toBe(plot.layers[0].ticks.kind === "cursor");
      expect(about.includes("up to the cursor"), about).toBe(plot.layers[0].ticks.kind === "upto");
      return about;
    };
    for (const id of ["spread", "rank", "relation"]) said("propose.candidates", "candidates", id);
    said("predict.predictions", "predictions", "spread");
    said("inputs.observations", "observations", "spread");
    const series = runOf(["a", "b"].flatMap((series_id) => [0, 1, 2].map((time) => ({ time, value: time, series_id }))), { type: "pmp.observation-batch", path: "observations" });
    const [two] = samplesOf(series);
    expect(asked(questionsFor(two, two.tables[0]), "rank").plot.layers[0]).toMatchObject({ stat: "mean", ticks: { kind: "upto" } });
    // Batches that give earlier observations again.
    const messages = [0, 1].map((tick) => message({ observations: Array.from({ length: 10 * (tick + 1) }, (_, time) => ({ time, value: time, observation_id: `o${time}` })) }, { idx: tick, tick, source: "a.b", type: "pmp.observation-batch" }));
    const [own] = samplesOf({ ...runOf([], { type: "pmp.observation-batch" }), messages });
    expect(asked(questionsFor(own, own.tables[0]), "spread").about).toContain("counts each time");
    expect(said("inputs.observations", "observations", "spread")).not.toContain("counts each time");
  });

  it("ask nothing of what is another for each row", () => {
    const observed = questionsFor(...find("inputs.observations", "observations"));
    expect(observed.map((q) => q.ask).filter((ask) => /each observation|Which observation/.test(ask))).toEqual([]);
    expect(ids(questionsFor(...find("inputs.observations", "numbers")))).not.toContain("count");
  });

  it("relate a number to a score rather than to another", () => {
    const candidates = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, aa: i, value: -i, "x-fitness": i, parameters: { r: i } }));
    const [own] = samplesOf(runOf(candidates, { type: "pmp.candidate-set", path: "candidates" }));
    const table = own.tables.find((t) => t.name === "candidates")!;
    expect(asked(questionsFor(own, table, "aa"), "relation").plot.layers[0].x).toBe("@score");
  });

  it("ask of what is drawn of an observation, not of its value beside it", () => {
    expect(numbersOf(find("inputs.observations", "observations")[1]).map((c) => c.role).filter((role) => role === "value" || role === "shown")).toEqual(["shown"]);
  });

  it("make one line of messages that add to each other, though no type says that they do", () => {
    const one = (tick: number) => message({ rows: [{ time: tick, value: tick }] }, { idx: tick, tick, source: "a.b" });
    const run = { ...runOf([], { ticks: 4 }), messages: [0, 1, 2, 3].map(one) };
    const [own] = samplesOf(run);
    const { plot } = asked(questionsFor(own, own.tables[0]), "time");
    expect(plot.layers[0].lines).not.toContain("tick");
    expect(plot.layers[0].ticks.kind).toBe("upto");
    const forecast = (tick: number) => message({ rows: [0, 1].map((h) => ({ time: tick + h, value: h })) }, { idx: tick, tick, source: "a.b" });
    const [again] = samplesOf({ ...run, messages: [0, 1, 2, 3].map(forecast) });
    expect(asked(questionsFor(again, again.tables[0]), "time").plot.layers[0]).toMatchObject({ ticks: { kind: "cursor" }, lines: expect.arrayContaining(["tick"]) });
  });

  it("look at the cursor's message, or at all so far when one has few rows or adds to the others", () => {
    const scope = (source: string, table: string, id: string) => asked(questionsFor(...find(source, table)), id).plot.layers[0].ticks.kind;
    expect(scope("predict.predictions", "predictions", "spread")).toBe("cursor");
    expect(scope("inputs.observations", "observations", "time")).toBe("upto");
    expect(scope("assess.assessment", "scores", "spread")).toBe("upto");
  });

  it("work for a type that nobody described", () => {
    const [own] = samplesOf(runOf([0, 1, 2].flatMap((time) => ["u", "v"].map((variable_id) => ({ time, value: time, size: 2 * time, variable_id, name: `n${time}` })))));
    const questions = questionsFor(own, own.tables[0]);
    expect(ids(questions)).toEqual(["time", "ticks", "spread", "rank", "relation", "count", "plain"]);
    expect(asked(questions, "relation").ask).toBe("How does value relate to size?"); // no type says what the values are
    expect(asked(questions, "time").plot.facet.wrap).toBe("@variable");
  });
});

describe("every question of every table", () => {
  const cases = Object.entries({ ...RUNS, draws: DRAWS }).flatMap(([name, run]) =>
    samplesOf(run).flatMap((sample) =>
      sample.tables.filter((t) => t.columns.length > 1 && t.rows.length > 0).flatMap((table) => {
        const numbers = numbersOf(table).map((c) => c.name);
        return (numbers.length > 0 ? numbers.slice(0, 3) : [undefined]).flatMap((n) =>
          questionsFor(sample, table, n).map((question) => ({ name: `${name}: ${sample.stream.source} · ${table.name}: ${question.ask}`, run, question })));
      })),
  );

  it.each(cases)("$name", ({ run, question }) => {
    const { plot } = question;
    expect(readPlot(plot)).toEqual(plot);
    const compiled = made(run, plot);
    expect(compiled.empty, compiled.notes.join(" ")).toBe(false);
    expect(zigzags(plot, compiled)).toBe(0);
    expect(compiled.notes.join(" ")).not.toMatch(/There is no column|has no .* for |Several records share/);
  });
});

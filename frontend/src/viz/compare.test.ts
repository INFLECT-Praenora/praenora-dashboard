import { describe, expect, it } from "vitest";
import { message, messagesOf, RUNS } from "./__fixtures__/runs";
import { candidatesApart, center, coverage, ensemble, intervals, kindsOf, levelsOf, pairs, pit, residuals, type Derived } from "./compare";
import { tablesOf, type Cell, type Message, type Table } from "./table";

type Fields = Record<string, Cell>;

const predictionSet = (tick: number, issued_at: number, rows: Fields[], unit = "d"): Message =>
  message(
    {
      issued_at,
      time_unit: unit,
      predictions: rows.map((r) => ({ series_id: "S", variable_id: "x", prediction_kind: "observation", ...r })),
    },
    { type: "pmp.prediction-set", tick },
  );

const batch = (tick: number, rows: Fields[], unit = "d"): Message =>
  message(
    { time_unit: unit, window: { start: tick, end: tick + 1 }, observations: rows.map((r) => ({ series_id: "S", variable_id: "x", ...r })) },
    { type: "pmp.observation-batch", tick },
  );

const predictions = (...messages: Message[]): Table => tablesOf("pmp.prediction-set", messages)[0];
const observations = (...messages: Message[]): Table => tablesOf("pmp.observation-batch", messages)[0];
const tableOf = (rows: Fields[], name: string): Table => tablesOf(null, [message({ [name]: rows })])[0];
const said = (derived: Derived) => derived.notes.join("\n");

/** Draws 0, 1, ... with these values, constant from time 0 to 10. */
const flat = (values: number[], fields: Fields = {}) =>
  values.flatMap((value, draw) => [0, 10].map((time) => ({ time, value, draw, ...fields })));

describe("residuals", () => {
  it("is observed minus predicted, interpolated in time and never extrapolated", () => {
    const p = predictions(predictionSet(0, 1, [{ time: 1, value: 10 }, { time: 3, value: 20 }]));
    const o = observations(batch(1, [{ time: 2, value: 18 }, { time: 3, value: 19 }, { time: 3.1, value: 1 }, { time: 0.9, value: 1 }]));
    const { table } = residuals(p, o);
    expect(table.rows.map((r) => [r.time, r.observed, r.predicted, r.residual, r.lead_time])).toEqual([
      [2, 18, 15, 3, 1],
      [3, 19, 20, -1, 2],
    ]);
  });

  it("calls a comparison a fit when the observation was there as the prediction was issued", () => {
    const p = predictions(predictionSet(1, 2, [{ time: 0, value: 1 }, { time: 4, value: 1 }]));
    // At the time of issue itself: one that came with the tick, one that came after.
    const o = observations(batch(1, [{ time: 2, value: 5 }]), batch(2, [{ time: 2, value: 6 }]));
    expect(residuals(p, o, { phase: "all" }).table.rows.map((r) => [r.observed, r.phase])).toEqual([[5, "fit"], [6, "forecast"]]);
    expect(residuals(p, o, { phase: "forecast" }).table.rows).toHaveLength(1);
  });

  it("finds only forecasts in the example run, whose predictions start at their issue", () => {
    const p = predictions(...messagesOf(RUNS.estimatePredict, "predict.predictions"));
    const o = observations(...messagesOf(RUNS.estimatePredict, "inputs.observations"));
    const { table } = residuals(p, o, { phase: "all" });
    expect(table.rows).toHaveLength(87);
    expect(new Set(table.rows.map((r) => r.phase))).toEqual(new Set(["forecast"]));
  });

  it("says why nothing is left when every comparison is a fit", () => {
    const p = predictions(predictionSet(0, 20, [{ time: 0, value: 1 }, { time: 30, value: 1 }]));
    const o = observations(batch(0, [{ time: 5, value: 1 }, { time: 20, value: 1 }]));
    const found = residuals(p, o, { phase: "forecast" });
    expect(found.table.rows).toEqual([]);
    expect(said(found)).toContain("all 2 comparisons are fits");
  });

  it("counts a repeated observation once, from its first tick, but keeps replicates", () => {
    const p = predictions(predictionSet(0, 0, [{ time: 0, value: 0 }, { time: 9, value: 0 }]));
    const again: Fields[] = [{ time: 1, value: 5 }, { time: 1, value: 5 }, { time: 2, value: 6, observation_id: "b" }];
    const { table } = residuals(p, observations(batch(0, again), batch(1, again), batch(2, again)), { phase: "all" });
    expect(table.rows.map((r) => [r.observed, r.phase])).toEqual([[5, "fit"], [5, "fit"], [6, "fit"]]);
  });

  it("leaves out missing and censored observations, and says how many", () => {
    const p = predictions(predictionSet(0, 0, [{ time: 0, value: 0 }, { time: 9, value: 0 }]));
    const o = observations(
      batch(1, [
        { time: 1, value: 1 },
        { time: 2, value: null, missing: true },
        { time: 3, value: null, censoring: "left", upper_limit: 0.5 },
        { time: 4, value: 0.5, censoring: "left", upper_limit: 0.5 },
      ]),
    );
    const found = residuals(p, o);
    expect(found.table.rows).toHaveLength(1);
    expect(said(found)).toContain("1 missing and 2 censored observations are left out");
  });

  it("refuses to compare different time units", () => {
    const p = predictions(predictionSet(0, 0, [{ time: 0, value: 0 }, { time: 9, value: 0 }], "h"));
    const found = residuals(p, observations(batch(1, [{ time: 1, value: 1 }])));
    expect(found.table.rows).toEqual([]);
    expect(said(found)).toContain("the time of x is predicted in h, observed in d");
  });

  it("compares what has the same units, whatever else the streams hold", () => {
    const line = (unit: string, tick: number) => predictionSet(tick, 0, [{ time: 0, value: 0 }, { time: 9, value: 0 }], unit);
    const found = residuals(predictions(line("h", 0), line("d", 1)), observations(batch(2, [{ time: 1, value: 1 }], "h"), batch(3, [{ time: 2, value: 2 }])));
    expect(found.table.rows.map((r) => [r.tick, r.observed])).toEqual([[0, 1], [1, 2]]);
  });

  it("refuses to compare values of different units, by variable", () => {
    const rows = ["x", "y"].flatMap((variable_id) => [0, 9].map((time) => ({ time, value: 1000, variable_id, unit: variable_id === "x" ? "ug/L" : "mm" })));
    const o = observations(batch(1, [{ time: 1, value: 1, unit: "mg/L" }, { time: 1, value: 1, variable_id: "y", unit: "mm" }]));
    const found = residuals(predictions(predictionSet(0, 0, rows)), o);
    expect(found.table.rows.map((r) => r.variable)).toEqual(["y"]);
    expect(said(found)).toContain("the value of x is predicted in ug/L, observed in mg/L");
  });

  it("says that a unit of time is missing", () => {
    const found = residuals(tableOf([{ time: 0, value: 1 }, { time: 9, value: 1 }], "predictions"), observations(batch(1, [{ time: 1, value: 1, series_id: null, variable_id: null }])));
    expect(found.table.rows).toHaveLength(1);
    expect(said(found)).toContain("The predictions name no unit of time");
  });

  it("tells observations of one id at different times apart", () => {
    const p = predictions(predictionSet(0, 0, [{ time: 0, value: 0 }, { time: 9, value: 0 }]));
    const o = observations(batch(1, [{ time: 1, value: 1, observation_id: "0" }]), batch(2, [{ time: 2, value: 1, observation_id: "0" }]));
    expect(residuals(p, o).table.rows.map((r) => r.time)).toEqual([1, 2]);
  });

  it("uses the latest value of an observation given again, from the tick it was first there, and says so", () => {
    const p = predictions(predictionSet(1, 0, [{ time: 0, value: 0 }, { time: 9, value: 0 }]));
    const given = (tick: number, value: number | null) => batch(tick, [{ time: 1, value, observation_id: "a", missing: value === null }]);
    const found = residuals(p, observations(given(0, null), given(1, 3), given(2, 4)));
    expect(found.table.rows.map((r) => [r.observed, r.phase])).toEqual([[4, "fit"]]);
    expect(said(found)).toContain("1 observation was given again with another value");
    expect(said(found)).not.toContain("left out");
  });

  it("says that weights are not used", () => {
    const p = predictions(predictionSet(0, 0, [{ time: 0, value: 0 }, { time: 9, value: 0 }]));
    const weigh = (weight: number) => said(residuals(p, observations(batch(1, [{ time: 1, value: 1, weight }]))));
    expect(weigh(0.5)).toContain("weights are not used");
    expect(weigh(1)).not.toContain("weights");
  });

  it("says when what is observed was not predicted, and when the times do not meet", () => {
    const p = predictions(predictionSet(0, 0, [{ time: 0, value: 0 }, { time: 9, value: 0 }]));
    expect(said(residuals(p, observations(batch(1, [{ time: 1, value: 1, series_id: "T" }]))))).toContain("predicted are S x; observed are T x");
    expect(said(residuals(p, observations(batch(1, [{ time: 10, value: 1 }]))))).toContain("within the time range");
  });

  it("takes forecasts, or fits when there are no forecasts, when told to take the best there is", () => {
    const p = predictions(predictionSet(1, 2, [{ time: 0, value: 1 }, { time: 4, value: 1 }]));
    const [early, late] = [batch(1, [{ time: 2, value: 5 }]), batch(2, [{ time: 3, value: 6 }])];
    expect(residuals(p, observations(early, late), { phase: "either" }).table.rows.map((r) => r.phase)).toEqual(["forecast"]);
    const fits = residuals(p, observations(early), { phase: "either" });
    expect(fits.table.rows.map((r) => r.phase)).toEqual(["fit"]);
    expect(said(fits)).toContain("There are no forecasts to check: shows fits");
  });

  it("says when candidates are compared with different numbers of observations", () => {
    const line = (candidate: string, to: number) => [0, to].map((time) => ({ time, value: 1, "x-candidate": candidate }));
    const o = observations(batch(1, [{ time: 1, value: 1 }, { time: 5, value: 1 }]));
    expect(said(residuals(predictions(predictionSet(0, 0, [...line("a", 2), ...line("b", 9)])), o))).toContain("Candidates are compared with 1 to 2 observations each");
    expect(said(residuals(predictions(predictionSet(0, 0, [...line("a", 9), ...line("b", 9)])), o))).not.toContain("each");
  });

  it("takes several values at a time without a draw as members, like the intervals do", () => {
    const p = predictions(predictionSet(0, 0, [1, 2, 3, 4, 5].flatMap((value) => [0, 9].map((time) => ({ time, value })))));
    const o = observations(batch(1, [{ time: 3, value: 7 }]));
    expect(residuals(p, o).table.rows).toHaveLength(5);
    expect(ensemble(p, o).table.rows).toMatchObject([{ mean: 3, members: 5, error: 4 }]);
    expect(intervals(p).table.rows[0]).toMatchObject({ members: 5 });
  });

  it("compares one kind of prediction, never rows that are residuals already", () => {
    const rows = ["residual", "state", "latent_mean"].flatMap((prediction_kind) =>
      [0, 9].map((time) => ({ time, value: 1, prediction_kind })),
    );
    const o = observations(batch(1, [{ time: 1, value: 3 }]));
    const kinds = (options?: { kind: string }) =>
      residuals(predictions(predictionSet(0, 0, rows)), o, options).table.rows.map((r) => r.kind);
    expect(kinds()).toEqual(["latent_mean"]);
    expect(kinds({ kind: "state" })).toEqual(["state"]);
    expect(kinds({ kind: "residual" })).toEqual(["latent_mean"]);
  });

  it("can keep to the observations known at the cursor", () => {
    const p = predictions(predictionSet(0, 0, [{ time: 0, value: 0 }, { time: 9, value: 0 }]));
    const o = observations(batch(1, [{ time: 1, value: 1 }]), batch(2, [{ time: 2, value: 1 }]));
    expect(residuals(p, o, { known: 1 }).table.rows).toHaveLength(1);
  });
});

describe("intervals", () => {
  const at = (derived: Derived, level: number) => derived.table.rows.filter((r) => r.level === level && r.time === 0);

  it("takes quantiles at rank p (n + 1), so that limits cover what they say", () => {
    const values = Array.from({ length: 19 }, (_, i) => i + 1);
    const found = intervals(predictions(predictionSet(0, 0, flat(values))));
    expect(at(found, 90)[0]).toMatchObject({ lower: 1, upper: 19, members: 19 });
    expect(at(found, 50)[0]).toMatchObject({ lower: 5, upper: 15 });
  });

  it("leaves out a level that takes more members, and says so", () => {
    const found = intervals(predictions(predictionSet(0, 0, flat([1, 2, 3, 4]))));
    expect(at(found, 50)[0]).toMatchObject({ lower: 1.25, upper: 3.75 });
    expect(at(found, 90)).toEqual([]);
    expect(said(found)).toContain("A 90% interval takes 19 members: it is not drawn, there are 4.");
    const mixed = [4, 4, 30].map((n, tick) => predictionSet(tick, tick, flat(Array.from({ length: n }, (_, i) => i))));
    expect(said(intervals(predictions(...mixed)))).toContain("A 90% interval takes 19 members: it is not drawn for 2 of 3 forecasts, which have fewer.");
  });

  it("says how many members a forecast has, not how many there were in all", () => {
    const at = (tick: number, names: string[], draws = 1) => predictionSet(tick, tick, names.flatMap((name) => flat(Array(draws).fill(1), { "x-candidate": name })));
    expect(said(intervals(predictions(at(0, ["a", "b"]), at(1, ["c", "d"]), at(2, ["e", "f", "g"]))))).toContain("Taken across 2 to 3 candidates of kind observation");
    expect(said(intervals(predictions(at(0, ["a", "b"], 2), at(1, ["c", "d"], 2))))).toContain("Taken across 4 draws of 2 candidates of kind observation");
    expect(said(intervals(predictions(predictionSet(0, 0, flat([1, 2, 3])))))).toContain("Taken across 3 draws of kind observation");
  });

  it("says when members are predicted at different times", () => {
    const rows = [...flat([1, 2, 3]), ...[2, 8].map((time) => ({ time, value: 1, draw: 3 }))];
    expect(said(intervals(predictions(predictionSet(0, 0, rows))))).toContain("not all members are predicted at the same times");
    expect(said(intervals(predictions(predictionSet(0, 0, flat([1, 2, 3])))))).not.toContain("same times");
  });

  it("uses a module's own quantiles, at the levels they give", () => {
    const rows = [0.1, 0.5, 0.9, 0.95].map((quantile) => ({ time: 0, value: quantile * 10, quantile, prediction_kind: "quantile" }));
    const found = intervals(predictions(predictionSet(0, 0, rows)));
    expect(found.table.rows.map((r) => [r.level, r.lower, r.upper])).toEqual([[80, 1, 9]]);
    expect(center(predictions(predictionSet(0, 0, rows))).table.rows[0]).toMatchObject({ time: 0, median: 5 });
  });

  const drawn = (derived: Derived) => [...new Set(derived.table.rows.map((r) => r.level))];
  const quantiles = (levels: number[]) => predictions(predictionSet(0, 0, levels.map((quantile) => ({ time: 1, value: quantile, quantile, prediction_kind: "quantile" }))));

  it("tells very wide and very narrow levels of a module apart", () => {
    expect(drawn(intervals(quantiles([0.0001, 0.0005, 0.4975, 0.5025, 0.9995, 0.9999]))).sort()).toEqual([0.5, 99.9, 99.98]);
  });

  it("says where a level is not drawn when it is elsewhere", () => {
    // 19 members up to time 10, of which 5 go on to time 20.
    const rows = Array.from({ length: 19 }, (_, draw) => (draw < 5 ? [0, 10, 20] : [0, 10]).map((time) => ({ time, value: draw, draw }))).flat();
    const found = intervals(predictions(predictionSet(0, 0, rows)));
    expect(new Set(found.table.rows.filter((r) => r.level === 90).map((r) => r.time))).toEqual(new Set([0, 10]));
    expect(said(found)).toContain("A 90% interval takes 19 members: it is not drawn at times that have fewer.");
  });

  it("says when the kind asked for is not there, and which stands for it", () => {
    const p = predictions(predictionSet(0, 0, flat([1, 2, 3])));
    const o = observations(batch(1, [{ time: 5, value: 1 }]));
    const missed = "There are no predictions of kind latent_mean: uses observation.";
    const options = { kind: "latent_mean" };
    for (const found of [intervals(p, options), center(p, options), residuals(p, o, options), pit(p, o, options)]) expect(found.notes).toContain(missed);
    for (const found of [intervals(p), center(p, { kind: "observation" })]) expect(said(found)).not.toContain("There are no");
    expect(said(intervals(predictions(predictionSet(0, 0, [])), options))).not.toContain("undefined");
  });

  it("draws the levels asked for", () => {
    const p = predictions(predictionSet(0, 0, flat(Array.from({ length: 19 }, (_, i) => i))));
    expect(drawn(intervals(p, { levels: [80] }))).toEqual([80]);
    expect(drawn(intervals(p, { levels: [] }))).toEqual([]);
  });

  it("draws of a module's quantiles the levels asked for, and says which it did not give", () => {
    const p = quantiles([0.05, 0.25, 0.75, 0.95]);
    expect(drawn(intervals(p))).toEqual([90, 50]);
    const some = intervals(p, { levels: [80, 90] });
    expect(drawn(some)).toEqual([90]);
    expect(said(some)).toContain("The module gave no quantiles for an 80% interval.");
  });

  it("tells which levels there can be, and why not", () => {
    const p = predictions(predictionSet(0, 0, flat(Array.from({ length: 19 }, (_, i) => i))));
    expect(levelsOf(p).map((l) => [l.level, l.on, l.lacks])).toEqual([
      [50, true, undefined], [80, false, undefined], [90, true, undefined],
      [95, false, "takes 39 members, there are 19"], [99, false, "takes 199 members, there are 19"],
    ]);
    expect(levelsOf(p, { levels: [60] }).filter((l) => l.on).map((l) => l.level)).toEqual([60]);
    expect(levelsOf(quantiles([0.05, 0.25, 0.75, 0.95])).map((l) => [l.level, l.on])).toEqual([[50, true], [90, true]]);
  });

  it("tells what there can be by the members of what is drawn, where that is known", () => {
    const p = predictions(predictionSet(0, 0, flat(Array.from({ length: 40 }, (_, i) => i))));
    expect(levelsOf(p).find((l) => l.level === 95)?.lacks).toBeUndefined();
    expect(levelsOf(p, {}, 36).find((l) => l.level === 95)?.lacks).toBe("takes 39 members, there are 36");
  });

  it("reads a table once for what it can have, however often the settings ask", () => {
    let read = 0;
    const p = predictions(predictionSet(0, 0, ["a", "b"].flatMap((c) => flat([1, 2, 3], { "x-candidate": c }))));
    const watched = { ...p, get rows() { read += 1; return p.rows; } };
    levelsOf(watched);
    candidatesApart(watched);
    kindsOf(watched);
    const once = read;
    levelsOf(watched, { levels: [80] });
    candidatesApart(watched, { levels: [80] });
    kindsOf(watched);
    expect(read).toBe(once);
    expect(levelsOf(watched, { kind: "state" }).length).toBeGreaterThan(0);
  });

  it("tells whether each candidate can have an ensemble of its own", () => {
    const of = (draws: number) => predictions(predictionSet(0, 0, ["a", "b"].flatMap((c) => flat(Array(draws).fill(1), { "x-candidate": c }))));
    expect(candidatesApart(of(3))).toEqual({});
    expect(candidatesApart(of(2))).toEqual({ lacks: "each candidate has 2 draws, an ensemble takes 3" });
    expect(candidatesApart(predictions(predictionSet(0, 0, flat([1, 2, 3]))))).toBeUndefined();
    expect(candidatesApart(quantiles([0.25, 0.75]))).toBeUndefined();
  });

  it("pools candidates and draws, or keeps candidates apart", () => {
    const rows = [...flat([1, 2, 3], { "x-candidate": "a" }), ...flat([11, 12, 13], { "x-candidate": "b" })];
    const p = predictions(predictionSet(0, 0, rows));
    expect(at(intervals(p), 50)).toMatchObject([{ members: 6 }]);
    expect(at(intervals(p, { pool: false }), 50).map((r) => [r.candidate, r.members])).toEqual([["a", 3], ["b", 3]]);
    expect(said(intervals(p, { pool: false }))).toContain("Taken across 3 draws of each candidate");
  });
});

describe("calibration", () => {
  /** A generator of its own: the numbers are the same on every machine. */
  const random = (seed: number) => () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const normal = (next: () => number) => Math.sqrt(-2 * Math.log(next())) * Math.cos(2 * Math.PI * next());

  /** `count` forecasts of `members` draws, each followed by one observation of `spread` times their noise. */
  const simulate = (count: number, members: number, spread: number) => {
    const next = random(7);
    const forecasts: Message[] = [];
    const batches: Message[] = [];
    for (let t = 0; t < count; t++) {
      const rows = Array.from({ length: members }, (_, draw) => ({ time: t + 0.5, value: normal(next), draw }));
      forecasts.push(predictionSet(t, t, rows));
      batches.push(batch(t + 1, [{ time: t + 0.5, value: spread * normal(next) }]));
    }
    return [predictions(...forecasts), observations(...batches)] as const;
  };

  it("is flat, and covers what it says, for a perfect ensemble of any size", () => {
    for (const members of [4, 20]) {
      const [p, o] = simulate(4000, members, 1);
      const bins = pit(p, o).table.rows;
      expect(bins).toHaveLength(10);
      for (const bin of bins) expect(Math.abs(Number(bin.density) - 1)).toBeLessThan(0.2);
      const levels = coverage(p, o).table.rows;
      expect(levels.map((r) => r.level)).toEqual(members === 4 ? [10, 20, 30, 40, 50, 60] : [10, 20, 30, 40, 50, 60, 70, 80, 90]);
      for (const r of levels) expect(Math.abs(Number(r.covered) - Number(r.level))).toBeLessThan(4);
    }
  });

  it("covers nothing with an ensemble that misses everything, however small", () => {
    for (const members of [3, 4, 5, 10, 19]) {
      const p = predictions(...Array.from({ length: 50 }, (_, t) => predictionSet(t, t, flat(Array.from({ length: members }, (_, i) => i)))));
      const o = observations(...Array.from({ length: 50 }, (_, t) => batch(t + 1, [{ time: (t % 10) + 0, value: 1000 + t }])));
      const found = coverage(p, o);
      expect(found.table.rows.length).toBeGreaterThan(0);
      for (const r of found.table.rows) expect(r.covered).toBe(0);
      if (members < 19) expect(said(found)).toContain("take more members than");
    }
  });

  it("ranks observations that equal several quantiles among all of them", () => {
    // 60 % of the values are 0, as the 5, 25 and 50 % quantiles say.
    const next = random(5);
    const levels = [[0.05, 0], [0.25, 0], [0.5, 0], [0.75, 1], [0.95, 2]];
    const forecasts = Array.from({ length: 2000 }, (_, t) => predictionSet(t, t, levels.flatMap(([quantile, value]) => [t, t + 1].map((time) => ({ time, value, quantile, prediction_kind: "quantile" })))));
    const observed = Array.from({ length: 2000 }, (_, t) => {
      const u = next();
      return batch(t + 1, [{ time: t + 0.5, value: u < 0.5 ? 0 : u < 0.75 ? 4 * (u - 0.5) : u < 0.95 ? 1 + 5 * (u - 0.75) : 2 + u }]);
    });
    const found = coverage(predictions(...forecasts), observations(...observed));
    for (const r of found.table.rows) expect(Math.abs(Number(r.covered) - Number(r.level))).toBeLessThan(4);
  });

  it("does not rank among draws interpolated between times, whose noise is averaged", () => {
    const p = predictions(predictionSet(0, 0, flat([1, 2, 3, 4])));
    const o = observations(batch(1, [{ time: 5, value: 2 }, { time: 10, value: 2 }]));
    const found = pit(p, o);
    expect(found.table.rows[0].total).toBe(1);
    expect(said(found)).toContain("1 observation lies between predicted times");
    const smooth = predictions(predictionSet(0, 0, flat([1, 2, 3, 4], { prediction_kind: "state" })));
    expect(pit(smooth, o).table.rows[0].total).toBe(2);
  });

  it("keeps candidates apart when told to, and counts observations, not comparisons", () => {
    const rows = [...flat([1, 2, 3], { "x-candidate": "a" }), ...flat([11, 12, 13], { "x-candidate": "b" })];
    const p = predictions(predictionSet(0, 0, rows));
    const o = observations(batch(1, [{ time: 10, value: 2 }]));
    for (const derive of [pit, coverage]) {
      const found = derive(p, o, { pool: false });
      expect(new Set(found.table.rows.map((r) => r.candidate))).toEqual(new Set(["a", "b"]));
      expect(said(found)).toContain("1 observation, counted once for each candidate");
    }
    expect(pit(p, o).table.rows[0].candidate).toBeUndefined();
  });

  it("says that fits do not test calibration", () => {
    const p = predictions(predictionSet(5, 5, flat([1, 2, 3, 4])));
    const o = observations(batch(1, [{ time: 0, value: 2 }]), batch(6, [{ time: 10, value: 2 }]));
    for (const compute of [pit, coverage]) {
      expect(said(compute(p, o))).not.toContain("test calibration");
      expect(said(compute(p, o, { phase: "fit" }))).toContain("Fits do not test calibration");
      expect(said(compute(p, o, { phase: "all" }))).toContain("Fits do not test calibration");
      expect(said(compute(p, o, { phase: "either" }))).not.toContain("test calibration");
    }
  });

  it("says how observations are counted", () => {
    const p = predictions(predictionSet(0, 0, flat([1, 2, 3])), predictionSet(1, 1, flat([1, 2, 3])));
    const o = observations(batch(2, [{ time: 10, value: 2 }]));
    expect(said(pit(p, o))).toContain("1 observation, counted once, by its latest forecast");
    expect(said(pit(p, o, { latest: undefined }))).toContain("counted once");
    const every = pit(p, o, { latest: false });
    expect(every.table.rows[0].total).toBe(2);
    expect(said(every)).toContain("1 observation, counted 2 times: once for each forecast");
    const two = observations(batch(2, [{ time: 10, value: 2 }, { time: 10, value: 2, series_id: "T" }]));
    const series = predictions(predictionSet(0, 0, [...flat([1, 2, 3]), ...flat([1, 2, 3], { series_id: "T" })]));
    expect(said(pit(series, two))).toContain("2 observations of 2 series");
  });

  it("takes many trajectories and observations in little time", () => {
    const p = predictions(predictionSet(0, 0, Array.from({ length: 130_000 }, (_, draw) => ({ time: 1, value: draw, draw }))));
    expect(ensemble(p, observations(batch(1, [{ time: 1, value: 5 }]))).table.rows).toMatchObject([{ members: 130_000 }]);
    const o = observations(batch(1, Array.from({ length: 40_000 }, (_, i) => ({ time: 10, value: i }))));
    const started = performance.now();
    pit(predictions(predictionSet(0, 0, flat([1, 2, 3]))), o);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("piles up at the ends when the ensemble is too narrow", () => {
    const [p, o] = simulate(1000, 20, 3);
    const bins = pit(p, o).table.rows.map((r) => Number(r.density));
    expect(Math.min(bins[0], bins[9])).toBeGreaterThan(2);
    const nominal90 = coverage(p, o).table.rows.find((r) => r.level === 90)!;
    expect(Number(nominal90.covered)).toBeLessThan(60);
  });

  it("gives the same ranks each time", () => {
    const [p, o] = simulate(50, 5, 1);
    expect(ensemble(p, o).table.rows).toEqual(ensemble(p, o).table.rows);
  });

  it("compares the ensemble's mean, once per observation of each forecast", () => {
    const p = predictions(predictionSet(0, 0, flat([1, 2, 6])));
    const { table } = ensemble(p, observations(batch(1, [{ time: 5, value: 7 }])));
    expect(table.rows).toMatchObject([{ mean: 3, median: 2, error: 4, members: 3, lead_time: 5, phase: "forecast" }]);
  });

  it("counts an observation once, by the latest forecast issued before it", () => {
    const p = predictions(predictionSet(0, 0, flat([1, 2, 3])), predictionSet(1, 1, flat([1, 2, 3])), predictionSet(2, 2, flat([1, 2, 3])));
    const o = observations(batch(2, [{ time: 10, value: 2 }]));
    expect(ensemble(p, o).table.rows.map((r) => r.tick)).toEqual([0, 1]);
    expect(ensemble(p, o, { latest: true }).table.rows.map((r) => r.tick)).toEqual([1]);
    expect(pit(p, o).table.rows.every((r) => r.count === 0 || r.total === 1)).toBe(true);
  });

  it("bins ranks at the given levels when a module gives quantiles", () => {
    const p = predictions(...messagesOf(RUNS.synthetic, "predict.summary"));
    const o = observations(...messagesOf(RUNS.synthetic, "inputs.observations"));
    const bins = pit(p, o).table.rows.filter((r) => r.variable === "x");
    expect(bins.map((r) => [r.from, r.to])).toEqual([[0, 0.05], [0.05, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 0.95], [0.95, 1]]);
    expect(new Set(coverage(p, o).table.rows.map((r) => r.level))).toEqual(new Set([50, 90]));
    const area = bins.reduce((sum, r) => sum + Number(r.density) * (Number(r.to) - Number(r.from)), 0);
    expect(area).toBeCloseTo(1);
  });

  it("warns that predictions without observation noise look overconfident", () => {
    const p = predictions(predictionSet(0, 0, flat([1, 2, 3], { prediction_kind: "state" })));
    const o = observations(batch(1, [{ time: 10, value: 2 }]));
    expect(said(pit(p, o))).toContain("hold no observation noise");
    expect(said(pit(predictions(predictionSet(0, 0, flat([1, 2, 3]))), o))).not.toContain("noise");
  });
});

describe("parameter pairs", () => {
  it("pairs the most shared parameters, each pair for the candidates that have both", () => {
    const candidate = (id: string, parameters: Record<string, number>) => ({ id, model: {}, parameters, status: "active", origin: "o" });
    const set = message({ candidates: [candidate("a", { k: 1, m: 2, rare: 9 }), candidate("b", { k: 3, m: 4 }), candidate("c", { k: 5 })] });
    const parameters = tablesOf("pmp.candidate-set", [set]).find((t) => t.name === "parameters")!;
    const found = pairs(parameters, 2);
    expect(found.table.rows.map((r) => [r.parameter_x, r.parameter_y, r.x, r.y, r.candidate])).toEqual([["k", "m", 1, 2, "a"], ["k", "m", 3, 4, "b"]]);
    expect(said(found)).toContain("the 2 most shared of 3 parameters");
  });
});

import { describe, expect, it } from "vitest";
import { detectRenderers, findRecordArrays, toSeries } from "./renderers";

const stateEstimate = {
  estimates: [
    { basis: "observation", series_id: "S01", time: 0.1, value: 10.0, variable_id: "population" },
    { basis: "observation", series_id: "S02", time: 0.3, value: 28.5, variable_id: "population" },
    { basis: "prior", series_id: "S01", time: 0.6, value: 11.5, variable_id: "population" },
  ],
  time_unit: "d",
};

describe("renderers", () => {
  it("offers a table and a series plot for time/value records", () => {
    expect(detectRenderers(stateEstimate)).toEqual(["json", "table", "series"]);
    expect(detectRenderers({ a: 1 })).toEqual(["json"]);
    expect(detectRenderers([{ a: 1 }, { a: 2 }])).toEqual(["json", "table"]);
    expect(detectRenderers(null)).toEqual(["json"]);
  });

  it("finds nested record arrays with their paths", () => {
    const found = findRecordArrays({ outer: { rows: [{ x: 1 }] }, top: [{ y: 2 }] });
    expect(found.map((f) => f.path)).toEqual(["outer.rows", "top"]);
  });

  it("groups points into series by their identifying fields", () => {
    const series = toSeries(stateEstimate.estimates);
    expect(series.map((s) => s.name)).toEqual(["S01 · population", "S02 · population"]);
    expect(series[0].points).toEqual([
      [0.1, 10.0],
      [0.6, 11.5],
    ]);
  });
});

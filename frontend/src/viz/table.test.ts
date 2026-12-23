import { describe, expect, it } from "vitest";
import { message, messagesOf, RUNS } from "./__fixtures__/runs";
import { columnWith, tablesOf, type Table } from "./table";

const names = (tables: Table[]) => tables.map((t) => t.name);
const table = (tables: Table[], name: string) => tables.find((t) => t.name === name)!;

describe("tables of messages of an unknown type", () => {
  it("makes a table of every record array and one of the messages themselves", () => {
    const tables = tablesOf("my.type", [
      message({ note: "a", window: { start: 0 }, items: [{ id: "x", at: { depth: 2 } }], deep: { rows: [{ v: 1 }] } }),
      message({ note: "b", window: { start: 1 }, items: [{ id: "y", at: { depth: 3 } }], deep: { rows: [] } }, { tick: 1 }),
    ]);
    expect(names(tables)).toEqual(["items", "deep.rows", "message", "numbers"]);
    expect(table(tables, "items").rows).toEqual([
      { id: "x", "at.depth": 2, note: "a", "window.start": 0, tick: 0 },
      { id: "y", "at.depth": 3, note: "b", "window.start": 1, tick: 1 },
    ]);
    expect(table(tables, "message").rows[1]).toEqual({ note: "b", "window.start": 1, tick: 1 });
    expect(table(tables, "numbers").rows).toEqual([
      { field: "window.start", value: 0, tick: 0 },
      { field: "window.start", value: 1, tick: 1 },
    ]);
  });

  it("names no two tables alike, and takes any field name", () => {
    const data = { message: [{ a: 1 }], numbers: [{ b: 2 }], diagnostics: [{ c: 3 }], loss: 1, constructor: 5, items: [{ id: "x" }] };
    const tables = tablesOf("my.type", [message(data, { diagnostics: { evaluations: 2 } })]);
    expect(names(tables)).toEqual(["data.message", "data.numbers", "data.diagnostics", "items", "message", "numbers", "diagnostics", "diagnostic numbers"]);
    expect(table(tables, "items").rows).toEqual([{ id: "x", loss: 1, constructor: 5, tick: 0 }]);
    expect(table(tables, "items").columns.every((c) => c.role === undefined || typeof c.role === "string")).toBe(true);
  });

  it("keeps an item's own field over the message's, and the envelope's tick over both", () => {
    const [items] = tablesOf("my.type", [message({ unit: "d", tick: 7, items: [{ unit: "h", tick: 9 }] }, { tick: 2 })]);
    expect(items.rows).toEqual([{ unit: "h", "data.tick": 9, "message.unit": "d", "message.tick": 7, tick: 2 }]);
  });

  it("keeps a table whose array is empty at every tick shown", () => {
    const tables = tablesOf("my.type", [message({ items: [] })]);
    expect(table(tables, "items").rows).toEqual([]);
  });

  it("leaves out arrays and long nested values, not failing on odd data", () => {
    expect(names(tablesOf("my.type", [message(null), message([1, 2]), message({ v: [1, 2, 3] })]))).toEqual(["message"]);
    expect(names(tablesOf("my.type", [message([{ a: 1 }])]))).toEqual(["data", "message"]);
  });

  it("types a column by its values and gives well-known names their role", () => {
    const [items] = tablesOf("my.type", [
      message({ items: [{ time: 0, value: null, series_id: "S", flag: true }, { time: 1, value: 2.5, series_id: "S", flag: false }] }),
    ]);
    const column = (name: string) => items.columns.find((c) => c.name === name)!;
    expect(column("time")).toMatchObject({ type: "number", role: "time" });
    expect(column("value")).toMatchObject({ type: "number", role: "value" });
    expect(column("series_id")).toMatchObject({ type: "category", role: "series" });
    expect(column("flag").type).toBe("category");
    expect(columnWith(items, "series")).toBe("series_id");
    expect(columnWith(items, "draw")).toBeUndefined();
  });

  it("has a table of the diagnostics its step gave with the message", () => {
    const tables = tablesOf("my.type", [message({ a: 1 }, { diagnostics: { loss: 0.5, inner: { steps: 3 } }, tick: 4 })]);
    expect(table(tables, "diagnostics").rows).toEqual([{ loss: 0.5, "inner.steps": 3, tick: 4 }]);
    expect(table(tables, "diagnostic numbers").rows).toHaveLength(2);
  });
});

describe("tables of the runtime's message types", () => {
  it("says what the tables hold", () => {
    const holds = (source: string, type: string) =>
      Object.fromEntries(tablesOf(type, messagesOf(RUNS.synthetic, source)).map((t) => [t.name, t.holds]));
    expect(holds("inputs.observations", "pmp.observation-batch").observations).toBe("observations");
    expect(holds("predict.predictions", "pmp.prediction-set").predictions).toBe("predictions");
    expect(holds("curate.survivors", "pmp.candidate-set")).toMatchObject({ candidates: "candidates", parameters: "parameters" });
    expect(holds("assess.assessment", "pmp.assessment").scores).toBe("scores");
  });

  it("gives candidates' parameters in long form, with their status and score", () => {
    const messages = messagesOf(RUNS.synthetic, "curate.survivors").slice(-1);
    const tables = tablesOf("pmp.candidate-set", messages);
    const candidates = table(tables, "candidates");
    const parameters = table(tables, "parameters");
    expect(candidates.rows[0]).toHaveProperty("parameters.r");
    expect(candidates.columns.some((c) => c.name.startsWith("model."))).toBe(false);
    expect(candidates.columns.find((c) => c.name === "x-fitness")).toMatchObject({ role: "score", better: "lower" });
    const first = parameters.rows.filter((r) => r.id === candidates.rows[0].id);
    expect(first.map((r) => r.parameter).sort()).toEqual(["K", "d", "r"]);
    expect(first[0]).toHaveProperty("status");
    expect(first[0]).toHaveProperty("x-fitness");
    expect(first[0]).not.toHaveProperty("parameters.r");
  });

  it("joins the members a prediction set lists to their rows", () => {
    const data = {
      issued_at: 20,
      time_unit: "s",
      predictions: [
        { series_id: "S", variable_id: "x", time: 21, prediction_kind: "state", value: 1, draw: 0, "x-candidate": "a" },
        { series_id: "S", variable_id: "x", time: 21, prediction_kind: "state", value: 2, draw: 1, "x-candidate": "b" },
      ],
      "x-members": [{ draw: 0, id: "a", used: true, "x-fitness": 0.7 }, { draw: 1, id: "b", used: true, "x-fitness": 0.9 }],
    };
    const predictions = tablesOf("pmp.prediction-set", [message(data)])[0];
    expect(predictions.rows.map((r) => r["member.x-fitness"])).toEqual([0.7, 0.9]);
    expect(columnWith(predictions, "candidate")).toBe("x-candidate");
    expect(columnWith(predictions, "issued")).toBe("issued_at");
    expect(columnWith(predictions, "score")).toBe("member.x-fitness");
  });

  it("falls back to the generic tables when a type lacks what its description names", () => {
    const tables = tablesOf("pmp.candidate-set", [message({ population: [{ id: "a" }] })]);
    expect(names(tables)).toEqual(["population", "message"]);
  });
});

describe("observations", () => {
  const observed = (observations: unknown[]) =>
    tablesOf("pmp.observation-batch", [message({ time_unit: "d", observations })])[0];

  it("are shown at their value, or where their censoring puts them", () => {
    const { rows } = observed([
      { time: 0, value: 3 },
      { time: 1, value: null, censoring: "left", upper_limit: 0.5 },
      { time: 2, value: null, censoring: "right", lower_limit: 9 },
      { time: 3, value: null, censoring: "interval", lower_limit: 2, upper_limit: 4 },
      { time: 4, value: null, missing: true },
    ]);
    expect(rows.map((r) => r.shown)).toEqual([3, 0.5, 9, 3, null]);
  });

  it("have the schema's defaults where a field is left out", () => {
    const { rows } = observed([{ time: 0, value: 3 }, { time: 1, value: 2, censoring: "left" }]);
    expect(rows.map((r) => [r.censoring, r.missing])).toEqual([["none", false], ["left", false]]);
  });
});

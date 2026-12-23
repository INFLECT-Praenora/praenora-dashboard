import { describe, expect, it } from "vitest";
import { newLayer, type Layer } from "./doc";
import { drawLayers, filtered, layerRows } from "./rows";
import { makeTable, type DataRow } from "./table";
import { thin } from "./thin";

const rows: DataRow[] = [
  { time: 0, value: 1, variable: "x", draw: 0, tick: 0 },
  { time: 0, value: 3, variable: "x", draw: 1, tick: 0 },
  { time: 1, value: -5, variable: "x", draw: 0, tick: 0 },
  { time: 1, value: null, variable: "y", draw: 0, tick: 0 },
];
const table = makeTable("t", rows, { columns: { variable: { role: "variable" } } });
const make = (fields: Partial<Layer>, facet = {}, log = {}) =>
  layerRows(newLayer({ source: "s", table: "t", mark: "point", x: "time", y: "value", ...fields }), table, facet, log);

describe("a layer's rows", () => {
  it("takes columns by name or by role, and leaves out rows without a place, saying so", () => {
    const made = make({ color: "@variable" });
    expect(made.rows.map((r) => [r.x, r.y, r.c])).toEqual([[0, 1, "x"], [0, 3, "x"], [1, -5, "x"]]);
    expect(made.notes.join()).toContain("1 record has no value");
  });

  it("filters before it aggregates", () => {
    const stat = (name: Layer["stat"], filters: Layer["filters"] = []) => make({ stat: name, filters }).rows.map((r) => [r.x, r.y]);
    expect(stat("mean")).toEqual([[0, 2], [1, -5]]);
    expect(stat("mean", [{ column: "draw", in: [1] }])).toEqual([[0, 3]]);
    expect(stat("mean", [{ column: "value", min: 2 }])).toEqual([[0, 3]]);
    expect(stat("rms")).toEqual([[0, Math.sqrt(5)], [1, 5]]);
    expect(stat("mae")[1]).toEqual([1, 5]);
    expect(stat("count")).toEqual([[0, 2], [1, 2]]);
  });

  it("aggregates within bins of x, each placed at its middle", () => {
    const wide = makeTable("t", Array.from({ length: 100 }, (_, i) => ({ time: i / 10, value: i < 50 ? 1 : 3, tick: 0 })));
    const layer = newLayer({ source: "s", table: "t", mark: "line", x: "time", y: "value", stat: "mean", bins: 2 });
    expect(layerRows(layer, wide, {}, {}).rows.map((r) => [r.x, r.y])).toEqual([[2.5, 1], [7.5, 3]]);
  });

  it("counts a histogram's bins, the same for every color", () => {
    const values = makeTable("t", Array.from({ length: 40 }, (_, i) => ({ value: i % 10, phase: i % 2 ? "a" : "b" })));
    const layer = newLayer({ source: "s", table: "t", mark: "histogram", x: "value", color: "phase", bins: 5 });
    const made = layerRows(layer, values, {}, {}).rows;
    expect(made.reduce((sum, r) => sum + Number(r.y), 0)).toBe(40);
    expect(new Set(made.map((r) => `${r.x}-${r.x2}`)).size).toBe(5);
  });

  it("bins each panel over its own range when the panels' X axes are free", () => {
    const values = makeTable("t", Array.from({ length: 40 }, (_, i) => ({ value: i % 2 ? i : i / 1000, parameter: i % 2 ? "big" : "small" })));
    const layer = newLayer({ source: "s", table: "t", mark: "histogram", x: "value", bins: 4 });
    const panels = (freeX: boolean) => {
      const made = layerRows(layer, values, { wrap: "parameter" }, { freeX }).rows;
      return ["big", "small"].map((name) => made.filter((r) => r.fw === name).length);
    };
    expect(panels(false)).toEqual([4, 1]);
    expect(panels(true)).toEqual([4, 4]);
  });

  it("leaves out what a log axis cannot show, and says so", () => {
    const made = make({}, {}, { y: true });
    expect(made.rows).toHaveLength(2);
    expect(made.notes.join()).toContain("1 record is not above 0");
  });

  it("names the entity a mark stands for: the candidate, else the draw, else the series", () => {
    expect(make({}).rows[0]).toMatchObject({ e: "0", k: "draw" });
    const named = makeTable("t", [{ time: 0, value: 1, series_id: "S", "x-candidate": "c7", draw: 1, tick: 3 }]);
    const layer = newLayer({ source: "s", table: "t", mark: "point", x: "time", y: "value" });
    expect(layerRows(layer, named, {}, {}).rows[0]).toMatchObject({ e: "c7", k: "candidate", t: 3 });
  });

  it("leaves out the values of a filter, so that others are shown when they come", () => {
    const status = makeTable("t", ["a", "b", "new"].map((s, tick) => ({ status: s, tick, value: 1 })));
    const layer = newLayer({ source: "s", table: "t", mark: "point", x: "tick", y: "value", filters: [{ column: "status", notIn: ["a"] }] });
    expect(layerRows(layer, status, {}, {}).rows.map((r) => r.x)).toEqual([1, 2]);
    expect(filtered(layer, status).rows.map((r) => r.status)).toEqual(["b", "new"]);
  });

  it("says which columns are not there", () => {
    const said = (fields: Partial<Layer>) => make(fields).notes.filter((n) => !n.includes("no value")).join();
    expect(said({ color: "gone" })).toBe("There is no column gone for the color.");
    expect(said({ mark: "point", shape: "gone" })).toContain("gone for the shape");
    expect(said({ lines: ["gone"] })).toContain("gone for the lines");
    expect(said({ filters: [{ column: "gone", in: [1] }] })).toBe("There is no column gone to filter by.");
    expect(said({ x: "@issued" })).toBe("The table t has no issue time for X.");
    // What a view colors by if it can, or marks if there is one, is no loss.
    expect(said({ color: "@series", lines: ["@series"] })).toBe("");
    expect(said({ mark: "rule", x: "@issued", y: undefined })).toBe("");
  });

  it("takes statistics of numbers only, and says so", () => {
    const made = make({ x: "variable", y: "variable", stat: "mean" });
    expect(made.rows).toEqual([]);
    expect(made.notes.join()).toContain("variable holds no numbers");
  });

  it("takes a rule's statistic of the axis it is on", () => {
    expect(make({ mark: "rule", x: "value", y: undefined, stat: "max" }).rows.map((r) => [r.x, r.y])).toEqual([[3, undefined]]);
    expect(make({ mark: "rule", x: undefined, y: "value", stat: "min" }).rows.map((r) => [r.x, r.y])).toEqual([[undefined, -5]]);
  });

  it("draws no band without its other end, nor of a statistic", () => {
    const made = make({ mark: "band" });
    expect(made.rows).toEqual([]);
    expect(made.notes.join()).toContain("Y end");
    expect(make({ mark: "band", y2: "draw", stat: "mean" }).rows).toHaveLength(3);
  });

  it("counts the categories of a histogram without numbers, and ignores a Y it does not show", () => {
    const made = make({ mark: "histogram", x: "variable", y: "variable" });
    expect(made.rows.map((r) => [r.x, r.y])).toEqual([["x", 3], ["y", 1]]);
    expect(made.y?.label).toBe("count");
  });

  it("takes the statistic of a heatmap from its colors", () => {
    const made = make({ mark: "heatmap", x: "tick", y: "variable", color: "value", stat: "mean" });
    expect(made.rows.map((r) => [r.x, r.y, r.c])).toEqual([[0, "x", (1 + 3 - 5) / 3]]);
    expect(made.color?.label).toBe("mean value");
  });
});

describe("bins", () => {
  const spread = (from: number, to: number, n = 50) => makeTable("t", Array.from({ length: n }, (_, i) => ({ value: from + ((to - from) * i) / (n - 1), y: i })));
  const histogram = (fields: Partial<Layer> = {}) => newLayer({ source: "s", table: "t", mark: "histogram", x: "value", ...fields });

  it("are the same for all layers of a panel", () => {
    const [a, b] = drawLayers([{ layer: histogram(), table: spread(0, 1) }, { layer: histogram(), table: spread(0, 10) }], {}, {});
    const width = (rows: typeof a.rows) => new Set(rows.map((r) => (Number(r.x2) - Number(r.x)).toFixed(6)));
    expect(width(a.rows)).toEqual(new Set(["0.500000"]));
    expect(width(b.rows)).toEqual(new Set(["0.500000"]));
  });

  it("do not move values that are as few as they", () => {
    const few = makeTable("t", [1, 2, 3, 3].map((value) => ({ value, y: value })));
    const layer = newLayer({ source: "s", table: "t", mark: "line", x: "value", y: "y", stat: "mean", bins: 12 });
    expect(layerRows(layer, few, {}, {}).rows.map((r) => r.x)).toEqual([1, 2, 3]);
  });

  it("have their limits as text for the tooltip", () => {
    expect(layerRows(histogram({ bins: 5 }), spread(0, 10), {}, {}).rows[0].b).toBe("0 to 2");
  });

  it("have the same width on a log axis, all of it above 0", () => {
    const made = layerRows(histogram({ bins: 6 }), makeTable("t", [1, 2, 5, 10, 100, 900].map((value) => ({ value }))), {}, { x: true }).rows;
    const ratios = made.map((r) => (Number(r.x2) / Number(r.x)).toFixed(4));
    expect(new Set(ratios).size).toBe(1);
    expect(Math.min(...made.map((r) => Number(r.x)))).toBeGreaterThan(0);
    expect(made.reduce((n, r) => n + Number(r.y), 0)).toBe(6);
  });
});

describe("a log axis", () => {
  it("leaves out statistics that it cannot show, after they are taken", () => {
    const values = makeTable("t", [[0, 5], [1, -5], [2, 3], [2, -1]].map(([time, value]) => ({ time, value })));
    const layer = newLayer({ source: "s", table: "t", mark: "line", x: "time", y: "value", stat: "mean" });
    const made = layerRows(layer, values, {}, { y: true });
    expect(made.rows.map((r) => [r.x, r.y])).toEqual([[0, 5], [2, 1]]);
    expect(made.notes.join()).toContain("1 value is not above 0");
  });

  it("leaves out marks with an end that it cannot show", () => {
    const made = make({ mark: "band", y: "value", y2: "draw" }, {}, { y: true });
    expect(made.rows.map((r) => [r.y, r.y2])).toEqual([[3, 1]]);
  });
});

describe("units", () => {
  it("are known by panel, for each axis", () => {
    const values = makeTable("t", [{ time: 1, value: 1, variable_id: "x", unit: "mg", time_unit: "d" }, { time: 1, value: 1, variable_id: "y", unit: "g", time_unit: "d" }]);
    const layer = newLayer({ source: "s", table: "t", mark: "point", x: "time", y: "value" });
    const { units } = layerRows(layer, values, { wrap: "variable_id" }, {});
    expect(units.x.map((u) => [u.panel.fw, u.unit])).toEqual([["x", "d"], ["y", "d"]]);
    expect(units.y.map((u) => [u.panel.fw, u.unit])).toEqual([["x", "mg"], ["y", "g"]]);
  });
});

describe("thinning", () => {
  const line = newLayer({ source: "s", table: "t", mark: "line", x: "time", y: "value", lines: ["draw"], color: "kind" });
  const lines = (n: number, length: number, kind = (draw: number) => (draw % 2 ? "odd" : "even")) =>
    layerRows(line, makeTable("t", Array.from({ length: n }, (_, draw) => Array.from({ length }, (_, time) => ({ time, value: Math.sin(time), draw, kind: kind(draw), tick: 0 }))).flat()), {}, {}).rows;

  it("drops whole lines, of every color, and says how many are left", () => {
    const kept = thin(line, lines(100, 10), 250);
    expect(kept.rows).toHaveLength(250);
    expect(new Set(kept.rows.map((r) => r.g)).size).toBe(25);
    const even = kept.rows.filter((r) => r.c === "even").length;
    expect(even).toBeGreaterThan(100);
    expect(even).toBeLessThan(150);
    expect(kept.note).toBe("Draws 25 of 100 lines.");
  });

  it("keeps some points of every category, whatever the order of the rows", () => {
    const point = newLayer({ source: "s", table: "t", mark: "point", x: "time", y: "value", color: "kind" });
    const many = layerRows(point, makeTable("t", Array.from({ length: 10_000 }, (_, i) => ({ time: i, value: i, kind: i === 77 ? "rare" : i % 2 ? "a" : "b" }))), {}, {}).rows;
    const { rows: kept, note } = thin(point, many, 5000);
    expect(kept).toHaveLength(5000);
    const count = (kind: string) => kept.filter((r) => r.c === kind).length;
    expect(count("rare")).toBe(1);
    expect(Math.abs(count("a") - count("b"))).toBeLessThan(20);
    expect(note).toBe("Draws 5000 of 10000 points.");
  });

  it("draws a line that is too long by its lowest and highest points", () => {
    const [long] = [lines(1, 100_000)];
    const { rows: kept, note } = thin(line, long, 1000);
    expect(kept.length).toBeLessThanOrEqual(1000);
    expect(kept.length).toBeGreaterThan(900);
    expect(Math.max(...kept.map((r) => Number(r.y)))).toBeGreaterThan(0.9999);
    expect(note).toContain("lowest and highest");
  });

  it("keeps the latest of what cannot be left out here and there", () => {
    const cells = newLayer({ source: "s", table: "t", mark: "heatmap", x: "tick", y: "name", color: "value" });
    const made = layerRows(cells, makeTable("t", Array.from({ length: 100 }, (_, tick) => ({ tick, name: "a", value: tick }))), {}, {}).rows;
    const { rows: kept, note } = thin(cells, made, 30);
    expect(kept.map((r) => r.x)).toEqual(Array.from({ length: 30 }, (_, i) => 70 + i));
    expect(note).toBe("Draws the last 30 of 100 cells.");
  });

  it("changes nothing that fits", () => {
    const some = lines(3, 4);
    expect(thin(line, some, 12)).toEqual({ rows: some });
  });
});

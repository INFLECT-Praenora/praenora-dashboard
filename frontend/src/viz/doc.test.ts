import { describe, expect, it } from "vitest";
import { MAX_LAYERS, MAX_REFERENCES, newLayer, newPlot, readPlot } from "./doc";

const layer = { id: "a", source: "s.p", table: "t", mark: "line", ticks: { kind: "all" }, x: "time", y: "value" };

describe("reading a plot from a layout", () => {
  it("gives back what was written", () => {
    const plot = newPlot({ title: "T", layers: [newLayer({ source: "s.p", table: "t", mark: "line", x: "@time", y: "value" })] });
    expect(readPlot(JSON.parse(JSON.stringify(plot)))).toEqual(plot);
  });

  it("is null for anything that is not a plot", () => {
    for (const value of [undefined, null, 3, "x", [], {}, { layers: "no" }]) expect(readPlot(value)).toBeNull();
  });

  it("drops layers it cannot use and repairs the rest", () => {
    const plot = readPlot({
      layers: [layer, { ...layer, mark: "pie" }, { ...layer, source: 5 }, null, { ...layer, id: "b", ticks: { kind: "last", n: "many" }, filters: "no", style: { size: "big", color: "url(x)" } }],
      title: 7,
      facet: { wrap: 3 },
      style: { fontSize: 9000 },
      references: [{ axis: "z", at: 1 }, { axis: "y", at: 0 }],
    })!;
    expect(plot.layers.map((l) => l.id)).toEqual(["a", "b"]);
    expect(plot.layers[1]).toMatchObject({ ticks: { kind: "cursor" }, filters: [], style: {} });
    expect(plot.title).toBe("");
    expect(plot.facet).toEqual({});
    expect(plot.style.fontSize).toBeLessThanOrEqual(32);
    expect(plot.references).toEqual([{ axis: "y", at: 0 }]);
  });

  it("gives layers of the same id ids of their own", () => {
    const ids = readPlot({ layers: [layer, layer, layer] })!.layers.map((l) => l.id);
    expect(new Set(ids).size).toBe(3);
  });

  it("takes colors only as palette names or hexadecimal, and ramps by name", () => {
    const style = (value: object) => readPlot({ layers: [{ ...layer, style: value }] })!.layers[0].style;
    expect(style({ color: "series-3" }).color).toBe("series-3");
    expect(style({ color: "SERIES-3" }).color).toBe("series-3");
    expect(style({ color: "#12abEF" }).color).toBe("#12abef");
    expect(style({ color: "red;background:url(//x)" }).color).toBeUndefined();
    expect(style({ ramp: "viridis" }).ramp).toBe("viridis");
    expect(style({ ramp: "constructor" }).ramp).toBeUndefined();
    expect(readPlot({ layers: [], style: { colors: { a: "INK", b: "url(x)", constructor: "#ABCDEF" } } })!.style.colors).toEqual({ a: "ink", constructor: "#abcdef" });
  });

  it("keeps what a comparison is made with, and the values a filter leaves out", () => {
    const compares = { ...layer, derive: "residuals", against: "s.o", againstType: "o.t", options: { phase: "either", kind: 3 }, filters: [{ column: "c", notIn: ["x", null, {}] }] };
    expect(readPlot({ layers: [compares] })!.layers[0]).toMatchObject({
      against: "s.o", againstType: "o.t", options: { phase: "either" }, filters: [{ column: "c", notIn: ["x", null] }],
    });
  });

  it("takes whole numbers where parts mean nothing", () => {
    const plot = readPlot({ layers: [{ ...layer, bins: 7.4, options: { parameters: 2.6 } }], facet: { wrap: "v", limit: 2.5 }, x: { limit: 3.2 }, y: { min: 0.5 } })!;
    expect(plot.layers[0]).toMatchObject({ bins: 7, options: { parameters: 3 } });
    expect([plot.facet.limit, plot.x.limit, plot.y.min]).toEqual([3, 3, 0.5]);
  });

  it("has wrapped panels or a grid of them, not both", () => {
    expect(readPlot({ layers: [], facet: { wrap: "a", column: "b", row: "c" } })!.facet).toEqual({ wrap: "a" });
  });

  it("reads no plot of a later version, and no more layers and lines than can be drawn", () => {
    expect(readPlot({ version: 2, layers: [layer] })).toBeNull();
    expect(readPlot({ version: 1, layers: [layer] })).not.toBeNull();
    const plot = readPlot({ layers: Array.from({ length: 500 }, () => layer), references: Array.from({ length: 5000 }, () => ({ axis: "y", at: 1 })) })!;
    expect(plot.layers).toHaveLength(MAX_LAYERS);
    expect(plot.references).toHaveLength(MAX_REFERENCES);
  });
});

describe("the options of a computed table", () => {
  const options = (given: unknown) =>
    readPlot({ layers: [{ id: "a", source: "s", table: "t", mark: "band", options: given }] })!.layers[0].options;

  it("keep the levels of intervals that there can be, in order, each once", () => {
    expect(options({ levels: [90, 50, 90, "80", 0, 100, 99.9, Number.NaN] })).toEqual({ levels: [50, 90, 99.9] });
    expect(options({ levels: [] })).toEqual({ levels: [] });
    expect(options({ levels: 50 })).toBeUndefined();
    expect(options({ levels: [99.98, 0.5] })).toEqual({ levels: [0.5, 99.98] }); // of quantiles that a module may give
    expect(options({ levels: Array.from({ length: 90 }, (_, i) => i + 1) })?.levels).toHaveLength(50);
  });

  it("say only what differs from the default", () => {
    expect(options({ pool: true, knownOnly: false })).toBeUndefined();
    expect(options({ pool: false, knownOnly: true, latest: false })).toEqual({ pool: false, knownOnly: true, latest: false });
  });
});

describe("the saved view of a plot", () => {
  it("is known by its id and when it was read, or not at all", () => {
    const of = (saved: unknown) => readPlot({ layers: [], saved })!.saved;
    expect(of({ id: "v1", at: "2026-01-01", more: 1 })).toEqual({ id: "v1", at: "2026-01-01" });
    for (const nonsense of ["v1", { id: "v1" }, { id: 3, at: "x" }, null]) expect(of(nonsense)).toBeUndefined();
  });
});

// @vitest-environment node
import { describe, expect, it } from "vitest";
import { compilePlot } from "./compile";
import { newLayer, newPlot } from "./doc";
import { fileName, toCsv, toSvg, toVegaLite } from "./export";
import { makeTable } from "./table";
import { LIGHT } from "./theme";

const table = makeTable("t", [
  { name: 'say "hi", you', value: 0.1 + 0.2, tick: 0 },
  { name: "two\nlines", value: null, tick: 1 },
]);
const plot = newPlot({ title: "T", layers: [newLayer({ source: "s", table: "t", mark: "point", x: "tick", y: "tick" })] });

describe("exports", () => {
  it("writes a table as CSV, with every digit and quoted text", () => {
    expect(toCsv(table)).toBe('name,value,tick\r\n"say ""hi"", you",0.30000000000000004,0\r\n"two\nlines",,1\r\n');
  });

  it("writes a plot on white, as SVG", async () => {
    const svg = await toSvg(compilePlot(plot, [{ table, notes: [] }], LIGHT, { width: 400, height: 300 }));
    expect(svg).toMatch(/^<svg/);
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain(LIGHT.series[0]);
  });

  it("sizes the panels of a picture as on the screen", async () => {
    const rows = ["x", "y", "z"].flatMap((name) => [1, 2].map((tick) => ({ name, tick, value: tick * 1e6 })));
    const panels = newPlot({ layers: [newLayer({ source: "s", table: "t", mark: "point", x: "tick", y: "value" })], facet: { wrap: "name" }, freeX: true, freeY: true });
    const svg = await toSvg(compilePlot(panels, [{ table: makeTable("t", rows), notes: [] }], LIGHT, { width: 500, height: 380 }));
    const [, width, height] = /width="(\d+)" height="(\d+)"/.exec(svg)!.map(Number);
    expect(width).toBeLessThanOrEqual(500);
    expect(height).toBeLessThanOrEqual(380);
  });

  it("writes a Vega-Lite specification that holds its data", () => {
    const spec = JSON.parse(toVegaLite(compilePlot(plot, [{ table, notes: [] }], LIGHT, { width: 400, height: 300 })));
    expect(spec.$schema).toContain("vega-lite/v6");
    expect(spec.data.values).toHaveLength(3); // two points, and the cursor's rule
  });

  it("names files by the plot, in characters that every system takes", () => {
    expect(fileName("Forecast: x/y (d)", "svg")).toBe("Forecast-x-y-d.svg");
    expect(fileName("", "csv")).toBe("plot.csv");
  });
});

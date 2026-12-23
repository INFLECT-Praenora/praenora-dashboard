// @vitest-environment node
import { describe, expect, it } from "vitest";
import { compilePlot, type Size } from "./compile";
import { newLayer, newPlot, type PlotDoc } from "./doc";
import { drawnSize, fitPanels } from "./fit";
import { makeTable } from "./table";
import { DARK } from "./theme";
import { viewOf } from "./vega";

const rows = (scale: number, names = ["a", "b", "c"]) =>
  names.flatMap((variable) => [0, 1, 2].map((time) => ({ variable, time, value: time * scale, name: `candidate-${time}` })));
const layer = (fields = {}) => newLayer({ source: "s", table: "t", mark: "point", x: "time", y: "value", ...fields });

async function fitted(plot: PlotDoc, size: Size, scale = 1, names?: string[]) {
  const compiled = compilePlot(plot, [{ table: makeTable("t", rows(scale, names)), notes: [] }], DARK, size);
  const view = viewOf(compiled);
  await view.runAsync();
  const before = drawnSize(view);
  await fitPanels(view, compiled);
  return { view, compiled, before, after: drawnSize(view) };
}

describe("fitting the panels of a plot to its room", () => {
  const size = { width: 510, height: 430 };
  const plots: Array<[string, PlotDoc, number]> = [
    ["wide labels", newPlot({ title: "T", layers: [layer()], facet: { wrap: "variable" }, freeY: true }), 1e6],
    ["axes in every panel", newPlot({ title: "T", layers: [layer()], facet: { wrap: "variable" }, freeX: true, freeY: true }), 1000],
    ["names on Y", newPlot({ title: "T", layers: [layer({ mark: "bar", x: "value", y: "name" })], facet: { wrap: "variable" } }), 1],
    ["a grid", newPlot({ layers: [layer()], facet: { column: "variable", row: "name" } }), 1],
    ["large text", newPlot({ title: "T", layers: [layer({ color: "name" })], facet: { wrap: "variable" }, style: { ...newPlot({}).style, fontSize: 18 } }), 1],
  ];

  it.each(plots)("fills it and no more: %s", async (_, plot, scale) => {
    const { after, compiled } = await fitted(plot, size, scale);
    expect(after.width).toBeLessThanOrEqual(size.width);
    expect(after.height).toBeLessThanOrEqual(size.height);
    expect(after.width).toBeGreaterThan(size.width - 24 * compiled.panels!.columns - 1);
    expect(after.height).toBeGreaterThan(size.height - 24 * compiled.panels!.lines - 1);
  });

  it("cuts a title that is longer than its axis, which would be drawn over others or beyond the edge", async () => {
    const titled = (title: string, wrap?: string) => fitted(newPlot({ layers: [layer()], facet: wrap ? { wrap } : {}, y: { title }, freeY: true }), { width: 120, height: 60 });
    for (const wrap of [undefined, "variable"]) {
      const [long, short] = [await titled("a title that says much more than there is room for along the axis", wrap), await titled("short", wrap)];
      expect(long.after.height, wrap).toBeLessThanOrEqual(short.after.height + 30);
    }
  });

  it("keeps panels large enough to read, and a chosen height", async () => {
    const plot = newPlot({ layers: [layer()], facet: { wrap: "variable" } });
    const small = await fitted(plot, { width: 60, height: 60 });
    expect(small.after.width).toBeGreaterThan(110);
    expect(small.view.signal("child_height")).toBe(80);
    const chosen = await fitted({ ...plot, style: { ...plot.style, height: 300 } }, size);
    expect(chosen.view.signal("child_height")).toBe(300);
  });

  it("makes room when new data need longer labels, and leaves the panels alone otherwise", async () => {
    const plot = newPlot({ layers: [layer()], facet: { wrap: "variable" }, freeY: true });
    const { view, compiled } = await fitted(plot, size);
    const panel = view.signal("child_width") as number;
    const next = async (scale: number) => {
      const made = compilePlot(plot, [{ table: makeTable("t", rows(scale)), notes: [] }], DARK, size);
      await view.data("rows", made.rows).runAsync();
      await fitPanels(view, compiled);
    };
    await next(2);
    expect(view.signal("child_width")).toBe(panel);
    await next(1e7);
    expect(view.signal("child_width")).toBeLessThan(panel);
    expect(drawnSize(view).width).toBeLessThanOrEqual(size.width);
  });

  it("leaves a plot of one panel to Vega", async () => {
    const { before, after } = await fitted(newPlot({ title: "T", layers: [layer()] }), size, 1e6);
    expect(after).toEqual(before);
    expect(after).toEqual(size);
  });
});

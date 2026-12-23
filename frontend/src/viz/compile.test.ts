// @vitest-environment node
import { describe, expect, it } from "vitest";
import { compile as compileVegaLite } from "vega-lite";
import * as vega from "vega";
import { message, messagesOf, RUNS, type FixtureRun } from "./__fixtures__/runs";
import { compilePlot, labelOf, ROW_LIMIT, ticksText, type Compiled } from "./compile";
import { newLayer, newPlot, type Derivation, type PlotDoc } from "./doc";
import { layerTables, type RunData } from "./layers";
import { makeTable, tablesOf, type Table } from "./table";
import { DARK, LIGHT } from "./theme";
import { layerFor, offers, plotOf, sampleIdx, type StreamSample } from "./views";

export function runData(run: FixtureRun): RunData {
  const byIdx = new Map(run.messages.map((m) => [m.idx, m]));
  return { streams: run.streams.streams, message: (idx) => byIdx.get(idx) };
}

function samples(run: FixtureRun): StreamSample[] {
  return run.streams.streams.map((stream) => ({
    stream,
    tables: tablesOf(stream.type, messagesOf(run, stream.source).slice(-1)),
  }));
}

async function render(compiled: Compiled, cursorTick: number | null = null): Promise<{ view: vega.View; svg: string }> {
  const warnings: string[] = [];
  const logger = { ...vega.logger(vega.Warn), warn: (...m: unknown[]) => (warnings.push(m.join(" ")), logger) } as unknown as vega.LoggerInterface;
  const { spec } = compileVegaLite(compiled.spec, { logger });
  const view = new vega.View(vega.parse(spec), { renderer: "none", logger });
  view.data("rows", compiled.rows).signal("cursorTick", cursorTick);
  await view.runAsync();
  expect(warnings).toEqual([]);
  return { view, svg: await view.toSVG() };
}

/** The items of every mark of a type, by the facet they are drawn in. */
function items(view: vega.View, type: string): vega.Item[] {
  const found: vega.Item[] = [];
  const visit = (node: { marktype?: string; role?: string; items?: unknown[] }) => {
    if (node.marktype === type && node.role === "mark") found.push(...(node.items as vega.Item[]));
    else if (node.role === undefined || !/axis|legend|title|header/.test(node.role)) (node.items ?? []).forEach((i) => visit(i as never));
  };
  visit((view.scenegraph() as unknown as { root: never }).root);
  return found;
}

interface LegendSymbol { fill?: string; stroke?: string; shape: string; datum: { value: string } }

function legendSymbols(view: vega.View): LegendSymbol[] {
  const found: LegendSymbol[] = [];
  const visit = (node: { role?: string; items?: unknown[] }) => {
    if (node.role === "legend-symbol") found.push(...(node.items as LegendSymbol[]));
    else (node.items ?? []).forEach((i) => visit(i as never));
  };
  visit((view.scenegraph() as unknown as { root: never }).root);
  return found;
}

function texts(view: vega.View, role: string): string[] {
  const found: string[] = [];
  const visit = (node: { role?: string; items?: unknown[] }) => {
    if (node.role === role) found.push(...(node.items as Array<{ text: string }>).map((i) => i.text));
    else (node.items ?? []).forEach((i) => visit(i as never));
  };
  visit((view.scenegraph() as unknown as { root: never }).root);
  return found;
}

const table = (rows: Array<Record<string, string | number>>): Table => makeTable("t", rows);
const point = (fields = {}) => newLayer({ source: "s", table: "t", mark: "point", x: "time", y: "value", ...fields });
const compile = (plot: PlotDoc, tables: Table[], theme = DARK) =>
  compilePlot(plot, tables.map((t) => ({ table: t, notes: [] })), theme, { width: 800, height: 400 });

describe("compiling a plot", () => {
  it("draws each layer's rows once, in their own facet", async () => {
    const plot = newPlot({ layers: [point({ mark: "line", lines: ["draw"] }), point()], facet: { column: "variable" } });
    const lines = table(["x", "y"].flatMap((variable) => [0, 1].flatMap((draw) => [0, 1, 2].map((time) => ({ variable, draw, time, value: time })))));
    const points = table([{ variable: "x", time: 1, value: 1 }, { variable: "y", time: 1, value: 2 }, { variable: "y", time: 2, value: 2 }]);
    const { view } = await render(compile(plot, [lines, points]));
    const drawn = items(view, "symbol");
    expect(drawn.map((i) => (i as unknown as { datum: { fc: string } }).datum.fc).sort()).toEqual(["x", "y", "y"]);
    expect(items(view, "line")).toHaveLength(2 * 2 * 3);
  });

  it("repeats rows that lack the facet's column in every facet, once for each value", async () => {
    const plot = newPlot({ layers: [point(), point({ mark: "rule", x: "issued_at", y: undefined })], facet: { column: "variable" } });
    const points = table(["x", "y", "z"].map((variable) => ({ variable, time: 1, value: 1, issued_at: 0 })));
    const issue = table([{ issued_at: 5 }, { issued_at: 5 }]);
    const { view } = await render(compile(plot, [points, issue]));
    expect(items(view, "rule")).toHaveLength(3);
  });

  it("colors a category the same in every layer, and by the colors chosen", () => {
    const plot = newPlot({ layers: [point({ color: "variable" }), point({ color: "variable" })], style: { colors: { y: "#123456" } } as never });
    const rows = table([{ variable: "x", time: 1, value: 1 }, { variable: "y", time: 1, value: 1 }]);
    const compiled = compile(plot, [rows, table([{ variable: "y", time: 1, value: 1 }])]);
    expect(Object.fromEntries(compiled.colors)).toEqual({ x: DARK.series[0], y: "#123456" });
  });

  it("uses one color when there are more categories than colors, and says so", () => {
    const rows = table(Array.from({ length: 12 }, (_, i) => ({ variable: `v${i}`, time: 1, value: i })));
    const compiled = compile(newPlot({ layers: [point({ color: "variable" })] }), [rows]);
    expect(compiled.colors.size).toBe(0);
    expect(compiled.notes.join()).toContain("12 values");
  });

  it("limits the panels to the values with most rows, and says so", () => {
    const rows = table(Array.from({ length: 30 }, (_, i) => Array.from({ length: i + 1 }, () => ({ variable: `v${i}`, time: 1, value: i }))).flat());
    const compiled = compile(newPlot({ layers: [point()], facet: { wrap: "variable", limit: 3 } }), [rows]);
    expect(new Set(compiled.rows.map((r) => r.fw))).toEqual(new Set(["v27", "v28", "v29"]));
    expect(compiled.notes.join()).toContain("3 of 30 panels");
  });

  it("thins the large layers only", () => {
    const many = table(Array.from({ length: ROW_LIMIT + 5000 }, (_, i) => ({ time: i, value: i })));
    const few = table(Array.from({ length: 30 }, (_, i) => ({ time: i, value: i })));
    const { rows, notes } = compile(newPlot({ layers: [point(), point({ name: "few" })] }), [many, few]);
    expect(rows.filter((row) => row.L === 1)).toHaveLength(30);
    expect(rows.length).toBeLessThanOrEqual(ROW_LIMIT);
    expect(notes.filter((note) => note.includes("Draws"))).toHaveLength(1);
  });

  it("writes the one value of an axis without needless digits", async () => {
    const plot = newPlot({ layers: [point()] });
    const labels = async (time: number) => {
      const { view } = await render(compile(plot, [table([{ time, value: 1 }, { time, value: 2 }])]));
      return texts(view, "axis-label");
    };
    expect(await labels(20)).toContain("20");
    expect(await labels(1234.5)).toContain("1,234.5");
    expect(await labels(0.00002)).toContain("0.00002");
  });

  it("gives every panel its X axis when the last line is not full", async () => {
    const plot = (n: number) => compile(newPlot({ layers: [point()], facet: { wrap: "name" } }), [table(Array.from({ length: n }, (_, i) => ({ name: `p${i}`, time: 1000, value: 1 })))]);
    const axes = async (n: number) => {
      const compiled = plot(n);
      const { view } = await render(compiled);
      expect(compiled.panels!.lines).toBeGreaterThan(1);
      return { axes: texts(view, "axis-label").filter((label) => label === "1,000").length, columns: compiled.panels!.columns };
    };
    expect((await axes(5)).axes).toBe(5);
    expect(await axes(4)).toEqual({ axes: 2, columns: 2 });
  });

  it("applies axis titles, limits, scales, text size and mark styles", async () => {
    const plot = newPlot({
      title: "My plot",
      layers: [point({ style: { color: "#ff0000", size: 200, shape: "square", opacity: 0.5 } })],
      x: { title: "days", min: 0, max: 10 },
      y: { title: "count", log: true },
      style: { fontSize: 20, grid: false, legend: true },
    });
    const { view, svg } = await render(compile(plot, [table([{ time: 1, value: 10 }, { time: 2, value: 100 }])]));
    for (const text of ["days", "count", "#ff0000", "20px"]) expect(svg).toContain(text);
    const [first] = items(view, "symbol") as unknown as Array<{ size: number; shape: string; opacity: number }>;
    expect(first).toMatchObject({ size: 200, shape: "square", opacity: 0.5 });
    expect((view.scale("x") as unknown as { domain(): number[] }).domain()).toEqual([0, 10]);
    expect((view.scale("y") as unknown as { base?: unknown }).base).toBeDefined();
  });

  it("shows text from a run as text, whatever it holds", async () => {
    const nasty = `<img src=x onerror=alert(1)>`;
    const rows = table([{ [`a.b['${nasty}`]: nasty, time: 1, value: 1 }, { [`a.b['${nasty}`]: "b", time: 1, value: 1 }]);
    const { svg } = await render(compile(newPlot({ layers: [point({ color: `a.b['${nasty}` })] }), [rows]));
    expect(svg).toContain("&lt;img");
    expect(svg).not.toContain("<img");
  });

  it("has one legend for all panels and layers, with a visible symbol for each entry", async () => {
    const rows = ["x", "y"].flatMap((variable) => [0, 1, 2].map((time) => ({ variable, time, value: time, issued_at: 1, level: time })));
    const plot = newPlot({
      layers: [
        point({ mark: "band", y2: "level", name: "interval" }), point({ mark: "line", name: "median" }),
        point({ mark: "rule", x: "issued_at", y: undefined, name: "issue time" }), point({ name: "observed", style: { color: "ink" } }),
      ],
      facet: { wrap: "variable" },
    });
    for (const layers of [plot.layers, plot.layers.toReversed()]) {
      const compiled = compile({ ...plot, layers }, layers.map(() => table(rows)));
      const { spec } = compileVegaLite(compiled.spec);
      expect(spec.legends).toHaveLength(1);
      const { view } = await render(compiled);
      const symbols = legendSymbols(view);
      expect(symbols.map((s) => s.datum.value).sort()).toEqual(["interval", "issue time", "median", "observed"]);
      for (const s of symbols) {
        expect([s.fill, s.stroke], s.datum.value).toContain(s.datum.value === "observed" ? DARK.ink : s.stroke);
        expect(s.shape, s.datum.value).toBe(["median", "issue time"].includes(s.datum.value) ? "stroke" : "circle");
        expect(s.shape === "stroke" ? s.stroke : s.fill, s.datum.value).toMatch(/^#/);
      }
    }
  });

  it("has one ramp for layers colored by the same numbers", () => {
    const rows = table([1, 2, 3].flatMap((time) => ["x", "y"].map((variable) => ({ variable, time, value: time, issued_at: time }))));
    const layers = [point({ mark: "line", color: "issued_at", lines: ["issued_at"] }), point({ color: "issued_at" }), point({ name: "observed" })];
    const { spec } = compileVegaLite(compile(newPlot({ layers, facet: { wrap: "variable" } }), [rows, rows, rows]).spec);
    expect(spec.legends).toHaveLength(1);
  });

  it("draws bars from zero, also where they are given their width", async () => {
    const rows = table([{ from: 0, to: 0.5, density: 1.5 }, { from: 0.5, to: 1, density: 0.5 }]);
    const layer = newLayer({ source: "s", table: "t", mark: "bar", x: "from", x2: "to", y: "density" });
    const { view } = await render(compile(newPlot({ layers: [layer] }), [rows]));
    const heights = (items(view, "rect") as unknown as Array<{ height: number }>).map((i) => i.height);
    expect(heights[0]).toBeCloseTo(3 * heights[1]);
    expect((view.scale("x") as unknown as { domain(): number[] }).domain()).toEqual([0, 1]);
  });

  it("gives bars over ticks a width, and no room beyond them", async () => {
    const rows = table([0, 1, 2, 3].map((tick) => ({ tick, value: 1 })));
    const layer = newLayer({ source: "s", table: "t", mark: "bar", x: "tick", stat: "count" });
    const { view } = await render(compile(newPlot({ layers: [layer] }), [rows]));
    expect((view.scale("x") as unknown as { domain(): number[] }).domain()).toEqual([-0.4, 3.4]);
  });

  it("gives the bar of the only tick no more room than others", async () => {
    const plot = newPlot({ layers: [newLayer({ source: "s", table: "t", mark: "bar", x: "tick", stat: "count" })] });
    const { view } = await render(compile(plot, [table([{ tick: 7 }, { tick: 7 }])]));
    const [bar] = items(view, "rect") as unknown as Array<{ x: number; width: number }>;
    expect(bar.width).toBeLessThan(200);
    expect(bar.x).toBeGreaterThan(200);
    expect(texts(view, "axis-label")).toContain("7");
  });

  it("keeps the unit of time in computed tables", () => {
    const run = RUNS.synthetic;
    const offer = offers(samples(run)).find((o) => o.view.id === "history")!;
    const [layer] = layerTables(plotOf(offer), runData(run), 4);
    const label = (name: string) => labelOf(layer.table.columns.find((c) => c.name === name)!, layer.table);
    expect(label("time")).toBe("time (d)");
    expect(label("issued_at")).toBe("issue time (d)");
  });

  it("draws the usual category as a dot", async () => {
    const batch = message({ observations: [{ time: 0, censoring: "left", upper_limit: 1 }, { time: 1, value: 2 }] });
    const layer = newLayer({ source: "s", table: "observations", mark: "point", x: "time", y: "@shown", shape: "@censoring" });
    const { view } = await render(compile(newPlot({ layers: [layer] }), [tablesOf("pmp.observation-batch", [batch])[0]]));
    const shapes = (items(view, "symbol") as unknown as Array<{ shape: string; datum: { s: string } }>).map((i) => [i.datum.s, i.shape]);
    expect(Object.fromEntries(shapes)).toEqual({ none: "circle", left: "square" });
  });

  it("says when there is nothing to draw", () => {
    expect(compile(newPlot({ layers: [point()] }), [table([])]).empty).toBe(true);
    expect(compile(newPlot({ layers: [point({ x: "gone" })] }), [table([{ time: 1, value: 1 }])]).notes.join()).toContain("gone");
  });

  it("dims what is not highlighted, in layers that have such entities only", async () => {
    const lines = makeTable("t", ["a", "b"].map((c) => ({ "x-candidate": c, time: 1, value: 1 })));
    const observed = makeTable("t", [{ series_id: "S", time: 1, value: 1 }]);
    const { view } = await render(compile(newPlot({ layers: [point(), point()] }), [lines, observed]));
    view.signal("highlight", "a").signal("highlightKind", "candidate");
    await view.runAsync();
    const drawn = items(view, "symbol") as unknown as Array<{ opacity: number; datum: { e: string } }>;
    const opacity = Object.fromEntries(drawn.map((i) => [i.datum.e, i.opacity]));
    expect(opacity.b).toBeLessThan(0.2);
    expect(opacity.a).toBe(1);
    expect(opacity.S).toBeGreaterThan(0.5);
  });

  it("wraps a legend that is wider than the plot", async () => {
    const names = ["a rather long name", "another long name", "a third long name", "and a fourth one"];
    const rows = table(names.map((variable, i) => ({ variable, time: i, value: i })));
    const plot = newPlot({ layers: [point({ color: "variable" })] });
    const at = async (width: number) => {
      const { view } = await render(compilePlot(plot, [{ table: rows, notes: [] }], DARK, { width, height: 300 }));
      return new Set((legendSymbols(view) as unknown as Array<{ y: number; mark: { group: { y: number } } }>).map((s) => s.y + s.mark.group.y)).size;
    };
    expect(await at(1200)).toBe(1);
    expect(await at(320)).toBeGreaterThan(1);
  });

  it("says which layer a note is about, when there are several", () => {
    const [good, bad] = [table([{ time: 1, value: 1 }]), makeTable("t", [{ time: 1, value: null }, { time: 2, value: 1 }])];
    expect(compile(newPlot({ layers: [point(), point({ name: "observed" })] }), [good, bad]).notes).toEqual(["observed: 1 record has no value and is not drawn."]);
    expect(compile(newPlot({ layers: [point({ name: "observed" })] }), [bad]).notes).toEqual(["1 record has no value and is not drawn."]);
  });

  it("marks the cursor in plots over ticks", async () => {
    const rows = table([{ tick: 0, value: 1 }, { tick: 9, value: 2 }]);
    const { view } = await render(compile(newPlot({ layers: [point({ x: "tick" })] }), [rows]));
    view.signal("cursorTick", 4);
    await view.runAsync();
    expect(items(view, "rule")).toHaveLength(1);
  });
});

interface Rect { x: number; y: number; width: number; height: number; opacity: number; fill: string; datum: Record<string, never> }
const rects = (view: vega.View) => items(view, "rect") as unknown as Rect[];
const bar = (fields = {}) => newLayer({ source: "s", table: "t", mark: "bar", x: "time", y: "value", ...fields });
const domain = (view: vega.View, name: string) => (view.scale(name) as unknown as { domain(): number[] }).domain();

describe("the cursor", () => {
  const ticks = (n: number) => table(Array.from({ length: n }, (_, tick) => ({ tick, value: tick, name: `p${tick % 4}` })));

  it("takes no room when it is beyond the ticks drawn", async () => {
    const compiled = compile(newPlot({ layers: [point({ x: "tick" })] }), [ticks(11)]);
    const width = async (cursor: number | null) => {
      const { view } = await render(compiled, cursor);
      const [rule] = items(view, "rule") as unknown as Array<{ opacity: number }>;
      return [view.signal("width"), rule.opacity];
    };
    const [usual] = await width(null);
    expect(await width(10)).toEqual([usual, 0.8]);
    for (const cursor of [12, 19, 300]) expect(await width(cursor)).toEqual([usual, 0]);
  });

  it("is not drawn over other panels", async () => {
    const { view } = await render(compile(newPlot({ layers: [point({ x: "tick" })], facet: { wrap: "name" } }), [ticks(8)]), 40);
    for (const rule of items(view, "rule") as unknown as Array<{ opacity: number; x: number }>) expect(rule).toMatchObject({ opacity: 0, x: 0 });
  });

  it("is not on a log axis at tick 0", async () => {
    const { svg } = await render(compile(newPlot({ layers: [point({ x: "tick" })], x: { log: true } }), [ticks(11)]), 0);
    expect(svg).not.toContain("NaN");
  });
});

describe("bars", () => {
  const colored = (a: number, b: number) => [{ time: 1, value: a, kind: "a" }, { time: 1, value: b, kind: "b" }, { time: 2, value: a, kind: "a" }];

  it("leave other layers their room when there is only one", async () => {
    const line = table(Array.from({ length: 21 }, (_, time) => ({ time, value: time })));
    const { view } = await render(compile(newPlot({ layers: [bar(), point({ mark: "line" })] }), [table([{ time: 5, value: 3 }]), line]));
    expect(domain(view, "x")).toEqual([0, 20]);
    expect(view.signal("width")).toBeGreaterThan(500);
  });

  it("stand beside each other at numbers", async () => {
    const { view } = await render(compile(newPlot({ layers: [bar({ color: "kind" })] }), [table(colored(3, 10))]));
    const [a, b] = rects(view).filter((r) => r.datum.mx === 1).sort((x, y) => x.x - y.x);
    expect(a.x + a.width).toBeLessThanOrEqual(b.x + 0.01);
    expect(a.width).toBeCloseTo(b.width);
  });

  it("stand beside each other in the bins of a log axis, where they cannot be stacked", async () => {
    const values = table(Array.from({ length: 40 }, (_, i) => ({ value: i % 4, kind: i % 2 ? "a" : "b" })));
    const { view } = await render(compile(newPlot({ layers: [bar({ mark: "histogram", x: "value", color: "kind", bins: 2 })], y: { log: true } }), [values]));
    const drawn = rects(view).sort((x, y) => x.x - y.x);
    for (let i = 1; i < drawn.length; i++) expect(drawn[i].x).toBeGreaterThanOrEqual(drawn[i - 1].x + drawn[i - 1].width - 0.01);
  });

  it("stand beside each other when there are more than colors", async () => {
    const values = table(Array.from({ length: 10 }, (_, i) => ({ value: i + 1, variable: "v", series: `s${i}` })));
    const compiled = compile(newPlot({ layers: [bar({ x: "value", y: "variable", color: "series" })] }), [values]);
    const { view } = await render(compiled);
    expect(new Set(rects(view).map((r) => r.y.toFixed(2))).size).toBe(10);
  });

  it("say when they cover each other", () => {
    const twice = table([{ time: 1, value: 1 }, { time: 1, value: 2 }]);
    expect(compile(newPlot({ layers: [bar()] }), [twice]).notes.join()).toContain("share a bar");
    expect(compile(newPlot({ layers: [bar({ color: "kind" })] }), [table(colored(3, 10))]).notes).toEqual([]);
  });

  it("let those of another layer show through", async () => {
    const [a, b] = [table([{ value: 1 }, { value: 2 }]), table([{ value: 1 }, { value: 4 }])];
    const layers = [bar({ mark: "histogram", x: "value", name: "a" }), bar({ mark: "histogram", x: "value", name: "b" })];
    const { view } = await render(compile(newPlot({ layers }), [a, b]));
    for (const rect of rects(view)) expect(rect.opacity).toBe(0.5);
  });

  it("have a width on a log axis", async () => {
    const values = table([1, 10, 100].map((time) => ({ time, value: time })));
    const { view, svg } = await render(compile(newPlot({ layers: [bar()], x: { log: true } }), [values]));
    expect(svg).not.toContain("NaN");
    const widths = rects(view).map((r) => r.width.toFixed(1));
    expect(new Set(widths).size).toBe(1);
    expect(Number(widths[0])).toBeGreaterThan(20);
  });

  it("can be many on a log axis", () => {
    const many = table(Array.from({ length: 150_000 }, (_, i) => ({ time: i, value: i + 1 })));
    expect(compile(newPlot({ layers: [bar()], y: { log: true } }), [many]).rows.length).toBeLessThanOrEqual(ROW_LIMIT + 1);
  });
});

describe("a heatmap", () => {
  const heat = (fields = {}) => newLayer({ source: "s", table: "t", mark: "heatmap", x: "tick", y: "name", color: "status", ...fields });
  const cells = (ticks: number[]) => table(ticks.flatMap((tick) => ["a", "b"].map((name) => ({ tick, name, status: tick % 2 ? "on" : "off", value: tick }))));

  it("shows every tick, and the gaps between them", async () => {
    const compiled = compile(newPlot({ layers: [heat()] }), [cells(Array.from({ length: 100 }, (_, i) => i))]);
    expect(compiled.notes).toEqual([]);
    expect(rects((await render(compiled)).view)).toHaveLength(200);
    const { view } = await render(compile(newPlot({ layers: [heat()] }), [cells([0, 1, 5])]), 5);
    expect(domain(view, "x")).toEqual([-0.5, 5.5]);
    expect((items(view, "rule") as unknown as Array<{ opacity: number }>)[0].opacity).toBe(0.8);
  });

  it("says when several rows share a cell", () => {
    expect(compile(newPlot({ layers: [heat()] }), [table([{ tick: 1, name: "a", status: "x" }, { tick: 1, name: "a", status: "y" }])]).notes.join()).toContain("share a cell");
    expect(compile(newPlot({ layers: [heat({ color: "value", stat: "mean" })] }), [cells([1, 1])]).notes).toEqual([]);
  });
});

describe("categories by value", () => {
  const errors = [["big", 1000, 2000, 3000], ["small", 0.3, 0.1, 0.2]] as const;
  const values = table(errors.flatMap(([variable, ...rms]) => rms.map((value, i) => ({ variable, candidate: `c${i + 1}`, value }))));
  const plot = (fields: Partial<PlotDoc>) =>
    compile(newPlot({ layers: [bar({ x: "value", y: "candidate", stat: "rms" })], facet: { wrap: "variable" }, y: { byValue: true, limit: 2 }, ...fields }), [values]);

  it("are ranked in each panel that has an axis of its own", () => {
    const { rows, notes } = plot({ freeY: true });
    const order = (panel: string) => rows.filter((r) => r.fw === panel).sort((a, b) => a.yo! - b.yo!).map((r) => r.y);
    expect(order("big")).toEqual(["c1", "c2"]);
    expect(order("small")).toEqual(["c2", "c3"]);
    expect(notes.join()).toContain("the first 2 of 3 values of candidate in each panel");
  });

  it("are ranked by their mean rank when the panels share an axis", () => {
    const { rows, notes } = plot({});
    expect(new Set(rows.map((r) => r.y))).toEqual(new Set(["c1", "c2"]));
    expect(notes.join()).toContain("mean rank over the panels");
  });
});

describe("colors", () => {
  const row = (fields: Record<string, string>) => table([{ time: 1, value: 1, ...fields }]);
  const drawnIn = (compiled: Compiled, i: number) => compiled.looks[i]?.color;

  it("of a layer do not depend on what other layers show", () => {
    const layers = [point({ name: "A", id: "layer-1" }), point({ name: "B", id: "layer-2" })];
    const both = compile(newPlot({ layers }), [row({}), row({})]);
    expect([drawnIn(both, 0), drawnIn(both, 1)]).toEqual(DARK.series.slice(0, 2));
    expect(drawnIn(compile(newPlot({ layers }), [table([]), row({})]), 1)).toBe(DARK.series[1]);
    expect(drawnIn(compile(newPlot({ layers: [{ ...layers[0], hidden: true }, layers[1]] }), [row({}), row({})]), 1)).toBe(DARK.series[1]);
    expect(drawnIn(compile(newPlot({ layers: layers.toReversed() }), [row({}), row({})]), 0)).toBe(DARK.series[1]);
  });

  it("are given out once, over all columns and layers", () => {
    const layers = [point({ color: "variable" }), point({ color: "phase" }), point({ name: "plain" })];
    const data = table([{ time: 1, value: 1, variable: "x", phase: "fit" }, { time: 1, value: 1, variable: "y", phase: "forecast" }]);
    const compiled = compile(newPlot({ layers }), [data, data, data]);
    const all = [...compiled.colors.values(), drawnIn(compiled, 2)];
    expect(all).toHaveLength(5);
    expect(new Set(all).size).toBe(5);
  });

  it("chosen for a layer or category are not given to others", () => {
    const data = table(["x", "y"].map((variable) => ({ time: 1, value: 1, variable })));
    const plain = compile(newPlot({ layers: [point({ color: "variable" }), point({ name: "A", style: { color: "series-1" } })] }), [data, data]);
    expect([...plain.colors.values()]).not.toContain(DARK.series[0]);
    const chosen = compile(newPlot({ layers: [point({ color: "variable" })], style: { colors: { y: DARK.series[0] } } as never }), [data]);
    expect(new Set(chosen.colors.values()).size).toBe(2);
  });

  it("of a category are the same in a plot with another layer", () => {
    const data = row({ variable: "x" });
    const alone = compile(newPlot({ layers: [point({ color: "variable" })] }), [data]).colors.get("x");
    expect(compile(newPlot({ layers: [point({ name: "plain" }), point({ color: "variable" })] }), [data, data]).colors.get("x")).toBe(alone);
  });

  it("are kept as other categories come and go", () => {
    const memory = new Map();
    const at = (names: string[]) =>
      compilePlot(newPlot({ layers: [point({ color: "variable" })] }), [{ table: table(names.map((variable) => ({ variable, time: 1, value: 1 }))), notes: [] }], DARK, { width: 400, height: 300 }, { colors: memory }).colors;
    expect(at(["b"]).get("b")).toBe(DARK.series[0]);
    expect(at(["a", "b"]).get("b")).toBe(DARK.series[0]);
    // A column of countless values has no colors, and none is remembered for it.
    at(Array.from({ length: 1000 }, (_, i) => `v${i}`));
    expect([...memory.get("variable").keys()]).toEqual(["b", "a"]);
  });

  it("are given to any name", async () => {
    const names = ["constructor", "toString", "__proto__", "line\u2028end"];
    const { view } = await render(compile(newPlot({ layers: [point({ color: "variable" })], facet: { wrap: "variable" } }), [table(names.map((variable) => ({ variable, time: 1, value: 1 })))]));
    const fills = (items(view, "symbol") as unknown as Array<{ fill: string }>).map((i) => i.fill);
    expect(new Set(fills).size).toBe(4);
    for (const fill of fills) expect(fill).toMatch(/^#/);
  });

  it("show numbers that are missing as such", async () => {
    const data = makeTable("t", [{ time: 1, value: 1, score: 5 }, { time: 2, value: 1, score: null }]);
    const { view } = await render(compile(newPlot({ layers: [point({ color: "score" })] }), [data]));
    const [, none] = items(view, "symbol") as unknown as Array<{ fill: string }>;
    expect(none.fill).toBe(DARK.muted);
  });

  it("of shapes run out as those of colors do", () => {
    const data = table(Array.from({ length: 9 }, (_, i) => ({ time: i, value: 1, series: `s${i}` })));
    const compiled = compile(newPlot({ layers: [point({ shape: "series" })] }), [data]);
    expect(compiled.notes.join()).toContain("series has 9 values, more than there are shapes");
  });
});

describe("panels", () => {
  it("are at most a hundred in all, and rows are counted in each of them", () => {
    const grid = table(Array.from({ length: 200 }, (_, i) => ({ time: i, value: i, a: `a${i % 50}`, b: `b${i % 47}` })));
    const many = table(Array.from({ length: 30_000 }, (_, i) => ({ time: i, value: i })));
    const compiled = compile(newPlot({ layers: [point(), point()], facet: { column: "a", row: "b", limit: 100 } }), [grid, many]);
    expect(new Set(compiled.rows.map((r) => `${r.fc} ${r.fr}`)).size).toBeLessThanOrEqual(100);
    expect(compiled.rows.length).toBeLessThanOrEqual(ROW_LIMIT);
  });

  it("are no higher than a canvas can be", () => {
    const names = table(Array.from({ length: 60 }, (_, i) => ({ time: 1, value: i, name: `n${i}` })));
    const { panels, notes } = compile(newPlot({ layers: [point()], facet: { wrap: "name", limit: 60 }, style: { height: 2000 } as never }), [names]);
    expect(panels!.lines * panels!.height!).toBeLessThanOrEqual(8000);
    expect(notes.join()).toContain("high");
  });

  it("say when nothing has their column", () => {
    expect(compile(newPlot({ layers: [point()], facet: { wrap: "gone" } }), [table([{ time: 1, value: 1 }])]).notes).toEqual(["No layer has the column gone to make panels of."]);
  });

  it("name the unit of their values, and how many a histogram counts", async () => {
    const data = table([{ variable_id: "x", unit: "mg", time: 1, value: 1 }, { variable_id: "y", unit: "g", time: 1, value: 1 }, { variable_id: "y", unit: "g", time: 1, value: 2 }]);
    const headers = async (layer: ReturnType<typeof point>) => texts((await render(compile(newPlot({ layers: [layer], facet: { wrap: "variable_id" }, freeY: true }), [data]))).view, "title-text");
    expect(await headers(point())).toEqual(expect.arrayContaining(["x (mg)", "y (g)"]));
    expect(await headers(bar({ mark: "histogram", x: "value" }))).toEqual(expect.arrayContaining(["x (mg) · n = 1", "y (g) · n = 2"]));
  });
});

describe("what a plot says", () => {
  const measured = (unit: string, time_unit: string) => table([{ time: 1, value: 1, unit, time_unit }]);

  it("names units that differ on one axis", () => {
    const layers = [point(), point({ name: "observed" })];
    expect(compile(newPlot({ layers }), [measured("mg", "d"), measured("mg", "d")]).notes).toEqual([]);
    expect(compile(newPlot({ layers }), [measured("mg", "d"), measured("g", "h")]).notes).toEqual([
      "The X axis has values in d and in h: they cannot be compared.", "The Y axis has values in mg and in g: they cannot be compared.",
    ]);
  });

  it("names the intervals drawn", async () => {
    const band = (levels: number[]) => {
      const rows = table(levels.flatMap((level) => [0, 1].map((time) => ({ time, level, lower: 0, upper: level, value: 1 }))));
      return compile(newPlot({ layers: [point({ mark: "band", derive: "intervals", y: "lower", y2: "upper", lines: ["level"] }), point({ mark: "line", name: "median" })] }), [rows, rows]);
    };
    expect(legendSymbols((await render(band([80]))).view).map((s) => s.datum.value)).toContain("80% interval");
    expect(legendSymbols((await render(band([50, 90]))).view).map((s) => s.datum.value)).toContain("50% and 90% intervals");
  });

  it("says which end of a score is good", async () => {
    const scores = makeTable("t", [{ name: "a", loss: 1 }, { name: "b", loss: 2 }], { columns: { loss: { role: "score", better: "lower" } } });
    const { view } = await render(compile(newPlot({ layers: [bar({ x: "loss", y: "name" })] }), [scores]));
    expect(texts(view, "axis-title")).toContain("loss (lower is better)");
  });

  it("puts the best first also by a mean, and keeps saying which end is good", async () => {
    const rows = Array.from({ length: 40 }, (_, i) => [0, 1].map((again) => ({ name: `n${i}`, loss: i + again }))).flat();
    const scores = makeTable("t", rows, { columns: { loss: { role: "score", better: "lower" } } });
    const plot = (stat: "mean" | "count") => newPlot({ layers: [newLayer({ source: "s", table: "t", mark: "bar", x: stat === "count" ? undefined : "loss", y: "name", stat })], y: { byValue: true, limit: 30 } });
    const best = compile(plot("mean"), [scores]);
    expect(new Set(best.rows.map((r) => r.y))).toEqual(new Set(Array.from({ length: 30 }, (_, i) => `n${i}`)));
    expect(texts((await render(best)).view, "axis-title").join(" ")).toContain("mean loss (lower is better)");
    expect(texts((await render(compile(plot("count"), [scores]))).view, "axis-title").join(" ")).not.toContain("better");
  });

  it("goes with the files made of it", () => {
    const plot = newPlot({ title: "T", layers: [point()] });
    const data = [{ table: makeTable("t", [{ time: 1, value: null }, { time: 1, value: 1 }]), notes: [] }];
    const spec = (caption?: boolean) => compilePlot(plot, data, LIGHT, { width: 400, height: 300 }, { caption }).spec as unknown as { usermeta: { notes: string[] }; title: { text: string; subtitle?: string[] } };
    expect(spec().usermeta.notes).toEqual(["1 record has no value and is not drawn."]);
    expect(spec().title.subtitle).toBeUndefined();
    expect(spec(true).title.subtitle!.join(" ")).toBe("1 record has no value and is not drawn.");
  });

  it("tells the editor how each layer looks and which axes hold categories", () => {
    const compiled = compile(newPlot({ layers: [point({ color: "name" }), point({ mark: "band", y2: "value", style: { color: "ink" } })] }), [table([{ time: 1, value: 1, name: "a" }]), table([{ time: 1, value: 1 }])]);
    expect(compiled.looks[0]).toMatchObject({ categories: ["a"], opacity: 0.8, size: 45 });
    expect(compiled.looks[1]).toMatchObject({ color: DARK.ink, opacity: 0.25 });
    expect(compiled.discrete).toEqual({ x: false, y: false });
  });

  it("labels a histogram's bar with its bin", () => {
    const compiled = compile(newPlot({ layers: [bar({ mark: "histogram", x: "value", bins: 2 })] }), [table([{ value: 0 }, { value: 10 }])]);
    expect(compiled.tips[0].map((t) => [t.field, compiled.rows[0][t.field]])).toEqual(expect.arrayContaining([["b", "0 to 5"], ["n", 1]]));
  });
});

describe("the views of a run", () => {
  const cases = Object.entries(RUNS).flatMap(([name, run]) => {
    const found = offers(samples(run));
    return found.map((offer) => ({ name: `${name}: ${offer.view.title} of ${offer.source}`, run, offer }));
  });

  it("covers every question for a run that has every type", () => {
    const ids = new Set(offers(samples(RUNS.synthetic)).map((o) => o.view.id));
    for (const id of [
      "observations", "trajectories", "history", "revisions", "intervals", "pit", "coverage", "residuals", "residual-histogram",
      "observed-predicted", "rms-lead", "rms-candidate", "parameter-values", "parameter-pairs", "parameter-ticks", "candidate-counts",
      "candidate-map", "candidate-ranking", "scores", "score-ticks", "numbers",
    ]) expect(ids).toContain(id);
    expect(new Set(offers(samples(RUNS.estimatePredict)).map((o) => o.view.id))).toContain("estimates");
  });

  it.each(cases)("$name draws", async ({ run, offer }) => {
    const plot = plotOf(offer);
    for (const theme of [DARK, LIGHT]) {
      const compiled = compilePlot(plot, layerTables(plot, runData(run), 3), theme, { width: 900, height: 500 });
      expect(compiled.empty, compiled.notes.join(" ")).toBe(false);
      const { svg } = await render(compiled);
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it("shows the error of fits by lead time when there are no forecasts to check", () => {
    const observations = [1, 2].map((time) => ({ time, variable_id: "x", value: 2 * time }));
    const predictions = [1, 2].flatMap((time) => ["a", "b"].map((candidate) => ({ time, variable_id: "x", value: 1, "x-candidate": candidate, prediction_kind: "state" })));
    const messages = [
      message({ observations }, { idx: 0, source: "in.o", type: "pmp.observation-batch" }),
      message({ issued_at: 3, predictions }, { idx: 1, source: "model.p", type: "pmp.prediction-set" }),
    ];
    const streams = messages.map(({ source, type, idx }) => ({ source, type, type_version: "1", idx: [idx], ticks: [0], logical_times: [0], bytes: [1] }));
    const found = offers(streams.map((stream, i) => ({ stream, tables: tablesOf(stream.type, [messages[i]]) })));
    const plot = plotOf(found.find((o) => o.view.id === "rms-lead")!);
    const compiled = compilePlot(plot, layerTables(plot, { streams, message: (idx) => messages[idx] }, 0), DARK, { width: 400, height: 300 });
    const leads = compiled.rows.filter((row) => row.L === 0).map((row) => row.x as number);
    expect(leads).toHaveLength(2);
    expect(Math.max(...leads)).toBeLessThan(0);
  });

  const drawnAs = (id: string, messages: Array<ReturnType<typeof message>>, tick = 0, change: (plot: PlotDoc) => void = () => {}) => {
    const streams = messages.map(({ source, type, idx, tick: at }) => ({ source, type, type_version: "1", idx: [idx], ticks: [at], logical_times: [0], bytes: [1] }));
    const found = offers(streams.map((stream, i) => ({ stream, tables: tablesOf(stream.type, [messages[i]]) })));
    const plot = plotOf(found.find((o) => o.view.id === id)!);
    change(plot);
    return compilePlot(plot, layerTables(plot, { streams, message: (idx) => messages[idx] }, tick), DARK, { width: 600, height: 400 });
  };
  const values = [1, 2, 3].map((time) => ({ series_id: "s", variable_id: "x", time, value: time }));

  it("tells censored observations from measured ones wherever it shows them", () => {
    const observations = [...values, { series_id: "s", variable_id: "x", time: 4, censoring: "left", upper_limit: 5 }];
    const messages = [
      message({ observations }, { idx: 0, source: "in.o", type: "pmp.observation-batch" }),
      message({ issued_at: 0, predictions: values.flatMap((v) => [0, 1, 2, 3].map((draw) => ({ ...v, draw, prediction_kind: "observation" }))) }, { idx: 1, source: "model.p", type: "pmp.prediction-set" }),
    ];
    for (const id of ["trajectories", "intervals"]) {
      const { rows } = drawnAs(id, messages);
      expect(new Set(rows.flatMap((r) => r.s ?? [])), id).toEqual(new Set(["none", "left"]));
    }
  });

  it("does not draw residuals among predicted values, and tells the kinds of those apart", () => {
    const predictions = ["latent_mean", "observation", "residual"].flatMap((prediction_kind) => values.map((v) => ({ ...v, prediction_kind })));
    const compiled = drawnAs("trajectories", [message({ issued_at: 0, predictions }, { idx: 0, source: "model.p", type: "pmp.prediction-set" })]);
    expect([...compiled.colors.keys()].sort()).toEqual(["latent_mean", "observation"]);
  });

  it("draws an ensemble for each candidate apart when asked to", () => {
    const observations = values.map((v) => ({ ...v, value: 9 }));
    const predictions = values.flatMap((v) => ["a", "b"].flatMap((candidate) => Array.from({ length: 19 }, (_, draw) => ({ ...v, value: draw, draw, "x-candidate": candidate, prediction_kind: "observation" }))));
    const messages = [
      message({ issued_at: 0, predictions }, { idx: 0, tick: 0, source: "model.p", type: "pmp.prediction-set" }),
      message({ observations }, { idx: 1, tick: 1, source: "in.o", type: "pmp.observation-batch" }),
    ];
    const apart = (plot: PlotDoc) => plot.layers.forEach((layer) => layer.derive && (layer.options = { ...layer.options, pool: false }));
    const lines = (id: string) => new Set(drawnAs(id, messages, 1, apart).rows.filter((r) => r.L === 0).map((r) => r.g)).size;
    expect([lines("coverage"), lines("intervals")]).toEqual([2, 4]);
    const ranks = drawnAs("pit", messages, 1, apart);
    expect([...ranks.colors.keys()]).toEqual(["a", "b"]);
    expect(ranks.notes.join()).not.toContain("share a bar");
  });

  it("offers an unknown type of message the generic views", () => {
    const data = { rows: [{ time: 0, value: 1, series_id: "a" }], loss: 0.5 };
    const stream = { source: "fit.report", type: "my.report", type_version: "0.1.0", idx: [0], ticks: [0], logical_times: [1], bytes: [10] };
    const found = offers([{ stream, tables: tablesOf("my.report", [message(data)]) }]);
    expect(found.map((o) => o.view.id).sort()).toEqual(["lines", "numbers"]);
  });
});

describe("the ticks of a plot", () => {
  it("are named for its layers, those of the same ticks together", () => {
    const plot = newPlot({ layers: [point({ name: "median" }), point({ name: "band" }), point({ name: "observed" }), point({ name: "error" }), point({ name: "gone" })] });
    const at = (ticks: number[], againstTicks?: number[]) => ({ table: table([]), notes: [], ticks, againstTicks });
    expect(ticksText(plot, [at([4]), at([4]), at([0, 1, 2, 3, 4]), at([0, 5, 90], [0, 1]), at([])])).toBe(
      "tick 4 (median, band), ticks 0–4 (observed), 3 of the ticks 0–90 with observations of ticks 0–1 (error)",
    );
    expect(ticksText(newPlot({ layers: [point()] }), [at([7])])).toBe("tick 7");
  });
});

describe("a first layer for a stream", () => {
  const first = (type: string, data: unknown, derive?: Derivation) => {
    const stream = { source: "s.p", type, type_version: "1", idx: [0], ticks: [0], logical_times: [0], bytes: [1] };
    const table = tablesOf(type, [message(data)])[0];
    return layerFor({ stream, tables: [table] }, table, derive);
  };

  it("draws values over time when there are any, else numbers over ticks", () => {
    expect(first("t", { rows: [{ time: 1, value: 2, series_id: "a" }] })).toMatchObject({ source: "s.p", type: "t", table: "rows", mark: "line", x: "time", y: "value" });
    expect(first("t", { rows: [{ name: "a", loss: 2 }] })).toMatchObject({ mark: "point", x: "tick", y: "loss" });
    expect(first("t", { rows: [{ name: "a" }] })).toMatchObject({ mark: "bar", x: "name", stat: "count" });
  });

  it("knows how each computed table is drawn", () => {
    const rows = { predictions: [{ time: 1, value: 2, prediction_kind: "state" }] };
    expect(first("pmp.prediction-set", rows, "intervals")).toMatchObject({ derive: "intervals", mark: "band", x: "time", y: "lower", y2: "upper" });
    expect(first("pmp.prediction-set", rows, "pit")).toMatchObject({ derive: "pit", mark: "bar", x: "from", x2: "to", y: "density" });
  });

  it("samples a stream by its first large message and a late one, which seldom changes as more arrive", () => {
    const stream = (bytes: number[]) => ({ source: "s", type: "t", type_version: "1", idx: bytes.map((_, i) => 10 + i), ticks: bytes.map((_, i) => i), logical_times: [], bytes });
    expect(sampleIdx(stream([20, 900, 1000, 30]))).toEqual([11, 13]);
    expect(sampleIdx(stream([20, 900, 1000, 30, 30, 30, 30]))).toEqual([11, 13]);
    expect(sampleIdx(stream([20]))).toEqual([10]);
    expect(sampleIdx(stream([]))).toEqual([]);
  });

  it("offers views over ticks for a stream of several messages", () => {
    const ids = (count: number) => {
      const run = RUNS.synthetic;
      const some = run.streams.streams.map((s) => ({ ...s, idx: s.idx.slice(0, count), ticks: s.ticks.slice(0, count), bytes: s.bytes.slice(0, count) }));
      return offers(samples(run).map(({ tables }, i) => ({ tables, stream: some[i] }))).map((o) => o.view.id);
    };
    for (const id of ["history", "revisions", "parameter-ticks", "candidate-map", "score-ticks"]) {
      expect(ids(1)).not.toContain(id);
      expect(ids(2)).toContain(id);
    }
    expect(ids(1)).toContain("candidate-counts");
  });

  it("offers what only later messages hold", () => {
    const stream = RUNS.synthetic.streams.streams.find((s) => s.source === "propose.candidates")!;
    const sampled = messagesOf(RUNS.synthetic, stream.source).filter((m) => sampleIdx(stream).includes(m.idx));
    const found = offers([{ stream, tables: tablesOf(stream.type, sampled) }]);
    expect(found.map((o) => o.view.id)).toContain("candidate-ranking");
  });
});

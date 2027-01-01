import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { compilePlot, type Compiled } from "./compile";
import { newLayer, newPlot, type Layer } from "./doc";
import { Drawing, rowAt, type Drawn } from "./drawing";
import { makeTable } from "./table";
import { DARK } from "./theme";
import type { Item, View } from "./vega";

type Heard = (event: unknown, item: unknown) => void;
const made = vi.hoisted(() => ({ views: [] as unknown[], heard: new Map<string, unknown>(), then: null as null | (() => void) }));

// Views are Vega's own, but draw on nothing: jsdom has no canvas. What they listen to is kept, to be called.
vi.mock("./vega", async (original) => {
  const real = await original<typeof import("./vega")>();
  return {
    viewOf: (compiled: Compiled) => {
      const view = real.viewOf(compiled);
      vi.spyOn(view, "finalize");
      vi.spyOn(view, "addEventListener").mockImplementation((type, handler) => (made.heard.set(type, handler), view));
      made.views.push(view);
      made.then?.();
      return view;
    },
  };
});

const views = made.views as View[];
const finalized = () => views.map((v) => vi.mocked(v.finalize).mock.calls.length > 0);

function compiled(count: number, fields: Partial<Layer> = {}): Compiled {
  const table = makeTable("t", Array.from({ length: count }, (_, i) => ({ tick: i, value: i, "x-candidate": `c${i}` })));
  return compilePlot(newPlot({ layers: [newLayer({ source: "s", table: "t", mark: "point", x: "tick", y: "value", ...fields })] }), [{ table, notes: [] }], DARK, { width: 300, height: 200 });
}
const broken = (): Compiled => ({ ...compiled(2), spec: { data: { name: "rows" }, mark: "point", encoding: { x: { field: "x", type: "quantitative", axis: { labelExpr: "no such(" } } } } as never });

let wanted: Drawn;
let drawing: Drawing;
const heard = { onDrawn: vi.fn(), onError: vi.fn(), onTip: vi.fn(), onPick: vi.fn() };
const settled = () => vi.waitFor(() => expect(drawing.busy).toBe(false));

// Loading Vega takes longer than `settled` waits on a busy machine: not within a test, then.
beforeAll(() => import("./vega"));

beforeEach(() => {
  views.length = 0;
  made.then = null;
  wanted = { compiled: compiled(3), cursorTick: 1, highlight: null };
  drawing = new Drawing(document.createElement("div"), () => wanted, heard);
});
afterEach(() => {
  drawing.close();
  vi.clearAllMocks();
});

describe("drawing a plot", () => {
  it("keeps its view while only the data change", async () => {
    drawing.update();
    await settled();
    wanted = { ...wanted, compiled: { ...wanted.compiled, rows: wanted.compiled.rows.slice(0, 2) } };
    drawing.update();
    await settled();
    expect(views).toHaveLength(1);
    expect(views[0].data("rows")).toHaveLength(2);
    expect(heard.onDrawn).toHaveBeenCalledTimes(2);
  });

  it("replaces its view when the plot is another one", async () => {
    drawing.update();
    await settled();
    wanted = { ...wanted, compiled: compiled(3, { mark: "line" }) };
    drawing.update();
    await settled();
    expect(finalized()).toEqual([true, false]);
  });

  it("draws one at a time and then the latest, so that a fast run does not keep it from ending", async () => {
    for (let n = 1; n <= 6; n++) {
      wanted = { ...wanted, compiled: compiled(n) };
      drawing.update();
      await Promise.resolve();
    }
    await settled();
    expect(heard.onDrawn.mock.calls.length).toBeLessThanOrEqual(2);
    expect(views.at(-1)!.data("rows").filter((r: { L: number }) => r.L === 0)).toHaveLength(6);
    expect(finalized().filter((done) => !done)).toHaveLength(1);
  });

  it("has the cursor and the highlight from its first drawing on", async () => {
    drawing.update();
    await settled();
    expect(views[0].signal("cursorTick")).toBe(1);
    wanted = { ...wanted, cursorTick: 2, highlight: { kind: "candidate", id: "c1" } };
    drawing.update();
    await settled();
    expect(["cursorTick", "highlight", "highlightKind"].map((name) => views[0].signal(name))).toEqual([2, "c1", "candidate"]);
    expect(views).toHaveLength(1);
    expect(heard.onDrawn).toHaveBeenCalledTimes(1); // no data were drawn
  });

  it("says why it fails, and draws again after that", async () => {
    const good = wanted;
    wanted = { ...wanted, compiled: broken() };
    drawing.update();
    await settled();
    expect(heard.onError).toHaveBeenLastCalledWith(expect.stringMatching(/./));
    wanted = good;
    drawing.update();
    await settled();
    expect(heard.onError).toHaveBeenLastCalledWith(null);
    expect(heard.onDrawn).toHaveBeenCalledTimes(1);
  });

  it("leaves nothing behind when it is closed while it draws", async () => {
    made.then = () => drawing.close();
    drawing.update();
    await settled();
    expect(finalized()).toEqual([true]);
    expect(heard.onDrawn).not.toHaveBeenCalled();
    drawing.update();
    expect(drawing.busy).toBe(false);
  });

  it("tells what the pointer is on", async () => {
    drawing.update();
    await settled();
    const row = wanted.compiled.rows.find((r) => r.L === 0)!;
    const item = { datum: row, mark: { marktype: "symbol", items: [] } };
    const at = (type: string) => made.heard.get(type) as Heard;
    at("mousemove")({ offsetX: 5, offsetY: 6 }, item);
    expect(heard.onTip).toHaveBeenLastCalledWith(expect.objectContaining({ x: 5, y: 6, rows: expect.arrayContaining([["value", "0"]]) }));
    at("mousemove")({ offsetX: 5, offsetY: 6 }, null);
    expect(heard.onTip).toHaveBeenLastCalledWith(null);
    at("click")({ shiftKey: true }, item);
    expect(heard.onPick).toHaveBeenLastCalledWith({ row, shift: true });
    at("click")({}, null);
    expect(heard.onPick).toHaveBeenLastCalledWith(null);
  });
});

describe("the row at the pointer", () => {
  const view = { origin: () => [10, 0] } as unknown as View;
  const at = (offsetX: number) => ({ offsetX }) as MouseEvent;

  it("is, for a line, that of its nearest point within the panel", () => {
    const items = [{ x: 0, datum: { L: 0, e: "a" } }, { x: 50, datum: { L: 0, e: "b" } }];
    const line = { ...items[0], mark: { marktype: "line", items, group: { x: 100, mark: { group: {} } } } } as unknown as Item;
    expect(rowAt(line, view, at(155))).toMatchObject({ e: "b" });
    expect(rowAt(line, view, at(112))).toMatchObject({ e: "a" });
  });

  it("is none for reference lines, axes and nothing", () => {
    expect(rowAt(null, view, at(0))).toBeUndefined();
    expect(rowAt({ datum: { L: -1 }, mark: { marktype: "rule", items: [] } } as unknown as Item, view, at(0))).toBeUndefined();
    expect(rowAt({ datum: { value: 3 }, mark: { marktype: "text", items: [] } } as unknown as Item, view, at(0))).toBeUndefined();
  });
});

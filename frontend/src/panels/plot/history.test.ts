import { describe, expect, it } from "vitest";
import { newLayer, newPlot } from "../../viz/doc";
import { adopted, kept, LONGEST, MOST_LEFT, readLeft, recorded, redone, same, undone, type History, type Shown } from "./history";

const NONE: History = { past: [], future: [] };
const shown = (title: string, original = newPlot({ title: "view" })): Shown => ({ plot: newPlot({ title }), original });

describe("the steps of a panel", () => {
  it("undoes and redoes a change", () => {
    const [a, b] = [shown("a"), shown("b")];
    const after = recorded(NONE, a, b);
    const back = undone(after, b)!;
    expect(back.shown).toEqual(a);
    expect(redone(back.history, a)!.shown).toEqual(b);
    expect(redone(back.history, a)!.history).toEqual(after);
    expect(undone(NONE, a)).toBeUndefined();
    expect(redone(after, b)).toBeUndefined();
  });

  it("forgets what was undone when something else is changed", () => {
    const [a, b, c] = [shown("a"), shown("b"), shown("c")];
    const back = undone(recorded(NONE, a, b), b)!;
    expect(recorded(back.history, a, c)).toEqual({ past: [a], future: [] });
  });

  it("counts no step for a document that stays the same", () => {
    const back = undone(recorded(NONE, shown("a"), shown("b")), shown("b"))!.history;
    expect(recorded(back, shown("a"), shown("a"))).toBe(back);
  });

  it("keeps the latest steps", () => {
    let history = NONE;
    for (let i = 0; i <= LONGEST; i++) history = recorded(history, shown(`${i}`), shown(`${i + 1}`));
    expect(history.past).toHaveLength(LONGEST);
    expect(history.past[0].plot.title).toBe("1");
  });

  it("compares documents by what they say", () => {
    const layer = newLayer({ id: "a", source: "s", table: "t", mark: "point" });
    const plot = newPlot({ layers: [layer] });
    expect(same(plot, newPlot({ layers: [{ ...layer, options: { pool: true, knownOnly: false } }] }))).toBe(true);
    expect(same(plot, newPlot({ layers: [{ ...layer, hidden: true }] }))).toBe(false);
    expect(same(plot, undefined)).toBe(false);
  });

  it("does not mind the order of what has none: colors, values left out, filters, what parts lines", () => {
    const of = (turned: boolean) => {
      const turn = <T,>(list: T[]) => (turned ? [...list].reverse() : list);
      const filters = turn([{ column: "@variable", notIn: turn(["x", "y"]) }, { column: "@kind", in: turn(["a", "b"]) }]);
      return newPlot({ layers: [newLayer({ id: "a", source: "s", table: "t", mark: "line", filters, lines: turn(["@series", "tick"]) })], style: { fontSize: 11, legend: true, grid: true, colors: Object.fromEntries(turn([["a", "#000000"], ["b", "#111111"]])) } });
    };
    expect(same(of(false), of(true))).toBe(true);
  });

  it("takes a saved view as the original of the steps that led to it", () => {
    const view = newPlot({ title: "view" });
    const [first, other] = [shown("a", view), shown("x", newPlot({ title: "another" }))];
    const saved = { ...newPlot({ title: "mine" }), saved: { id: "v1", at: "t" } };
    const history = adopted({ past: [other, first], future: [] }, view, saved);
    expect(history.past[0]).toBe(other);
    expect(history.past[1]).toMatchObject({ plot: { title: "a", saved: { id: "v1", at: "t" } }, original: saved });
    const { future } = adopted({ past: [], future: [first, other] }, view, saved);
    expect(future).toEqual([history.past[1], other]);
  });
});

describe("the plots left for the gallery", () => {
  it("keeps changed ones, the latest first, and none that is as it opened", () => {
    const view = newPlot({ title: "view" });
    const one = kept([], shown("a", view));
    expect(one).toHaveLength(1);
    expect(kept(one, { plot: view, original: view })).toBe(one);
    expect(kept(one, shown("b", view)).map((s) => s.plot.title)).toEqual(["b", "a"]);
    expect(kept(one, shown("a", view))).toHaveLength(1);
    let many: Shown[] = [];
    for (let i = 0; i < MOST_LEFT + 2; i++) many = kept(many, shown(`${i}`, view));
    expect(many).toHaveLength(MOST_LEFT);
    expect(MOST_LEFT).toBeGreaterThanOrEqual(10);
  });
});

it("gives the steps of a saved view its title, unless they had one of their own", () => {
  const view = newPlot({ title: "view" });
  const saved = { ...newPlot({ title: "mine" }), saved: { id: "v1", at: "t" } };
  const { past } = adopted({ past: [{ plot: { ...view, freeX: true }, original: view }, shown("own", view)], future: [] }, view, saved);
  expect(past.map((step) => step.plot.title)).toEqual(["mine", "own"]);
});

describe("plots left, from a layout", () => {
  it("are those that can be read, at most a few", () => {
    const plot = newPlot({ title: "a" });
    expect(readLeft([{ plot, original: plot }, { plot: 3 }, null, { plot, original: "x" }])).toEqual([{ plot, original: plot }, { plot }]);
    for (const nonsense of [undefined, "x", {}, 3]) expect(readLeft(nonsense)).toEqual([]);
    expect(readLeft(Array.from({ length: 30 }, () => ({ plot })))).toHaveLength(MOST_LEFT);
  });
});

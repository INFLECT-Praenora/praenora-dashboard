import { beforeEach, describe, expect, it } from "vitest";
import type { DockviewApi } from "dockview-react";
import { PANELS } from "../panels/registry";
import { buildDefault, forgetLast, layoutFromFile, loadLast, saveLast, settled, toFile } from "./layouts";

const doc = { grid: { root: { type: "branch", data: [] }, width: 1, height: 1, orientation: "HORIZONTAL" }, panels: {} };

describe("layout persistence", () => {
  beforeEach(() => localStorage.clear());

  it("remembers the last layout in the browser", () => {
    expect(loadLast()).toBeNull();
    saveLast(doc);
    expect(loadLast()).toEqual(doc);
    forgetLast();
    expect(loadLast()).toBeNull();
  });

  it("round-trips an exported layout file and rejects other JSON", () => {
    const text = toFile("mine", doc);
    expect(layoutFromFile(text)).toEqual({ name: "mine", layout: doc });
    expect(() => layoutFromFile('{"hello": 1}')).toThrow(/not a dashboard layout/);
    expect(() => layoutFromFile("not json")).toThrow();
  });
});

describe("a layout with an enlarged panel", () => {
  // Enlarging is of the moment: opened again, the other panels would be hidden, with no way to see why.
  const enlarged = { ...doc, grid: { ...doc.grid, maximizedNode: { location: [0] } } };

  it("is kept, saved to a file and opened without it", () => {
    localStorage.clear();
    saveLast(enlarged);
    expect(JSON.parse(localStorage.getItem("praenora.layout.last")!)).toEqual(doc);
    localStorage.setItem("praenora.layout.last", JSON.stringify(enlarged)); // kept by an earlier version
    expect(loadLast()).toEqual(doc);
    expect(JSON.parse(toFile("mine", enlarged)).layout).toEqual(doc);
    expect(layoutFromFile(JSON.stringify(enlarged)).layout).toEqual(doc);
    expect(settled(enlarged)).toEqual(doc);
    expect(enlarged.grid.maximizedNode).toBeDefined(); // the layout in use is left alone
  });

  it("may be anything", () => {
    for (const odd of [null, 3, {}, { grid: null }, { grid: 3 }]) expect(settled(odd)).toEqual(odd);
  });
});

describe("the default layout", () => {
  it("has a Plot tab beside the workflow, which is the one shown", () => {
    const added: Array<{ id: string; component: string; position?: { referencePanel: string; direction: string } }> = [];
    const active: string[] = [];
    buildDefault({ clear: () => {}, addPanel: (p: never) => added.push(p), getPanel: (id: string) => ({ api: { setActive: () => active.push(id) } }) } as unknown as DockviewApi);
    expect(added.find((p) => p.id === "plot")).toMatchObject({ component: "plot", position: { referencePanel: "graph", direction: "within" } });
    expect(active).toContain("graph");
    expect(added.every((p) => p.component in PANELS)).toBe(true);
  });
});

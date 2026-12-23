import { beforeEach, describe, expect, it } from "vitest";
import type { DockviewApi } from "dockview-react";
import { PANELS } from "../panels/registry";
import { buildDefault, forgetLast, layoutFromFile, loadLast, saveLast, toFile } from "./layouts";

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

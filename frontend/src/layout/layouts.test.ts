import { beforeEach, describe, expect, it } from "vitest";
import { forgetLast, layoutFromFile, loadLast, saveLast, toFile } from "./layouts";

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

import { describe, expect, it } from "vitest";
import { formatCell, nearest, tipRows } from "./tooltip";

describe("what a mark says", () => {
  it("lists the labelled fields of its row, numbers shortened", () => {
    const tip = [{ field: "c" as const, label: "candidate" }, { field: "x" as const, label: "time (d)" }, { field: "p0" as const, label: "gone" }];
    expect(tipRows(tip, { L: 0, c: "<b>c1</b>", x: 1 / 3 })).toEqual([["candidate", "<b>c1</b>"], ["time (d)", "0.3333"]]);
  });

  it("cuts long texts, which would cover the plot", () => {
    const [[, said]] = tipRows([{ field: "c", label: "note" }], { L: 0, c: "x".repeat(1024) });
    expect(said).toBe(`${"x".repeat(160)}…`);
  });

  it("writes numbers readably at any size", () => {
    expect([0, 12, 1234567, 0.0000123, 1.5e12, -2.5, true, null].map(formatCell)).toEqual([
      "0", "12", "1234567", "1.23e-5", "1.5e+12", "−2.5", "true", "–",
    ]);
  });

  it("keeps large numbers apart, such as times in seconds", () => {
    expect([1766500123, 1766500123.25, 123456.789, 9007199254740992000].map(formatCell)).toEqual(["1766500123", "1766500123.25", "123456.79", "9.007e+18"]);
  });

  it("finds the point of a line that is nearest to the pointer", () => {
    const items = [{ x: 0, y: 0, datum: "a" }, { x: 10, y: 50, datum: "b" }, { x: 20, y: 0, datum: "c" }];
    expect(nearest(items, 12)?.datum).toBe("b");
    expect(nearest(items, 16)?.datum).toBe("c");
    expect(nearest([], 1)).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { parseTicks, scopeLabel, selectTicks } from "./scope";

const ticks = [0, 2, 4, 6, 8];

describe("tick scopes", () => {
  it("at the cursor takes the message of that tick, or the latest before it", () => {
    expect(selectTicks(ticks, { kind: "cursor" }, 4)).toEqual([2]);
    expect(selectTicks(ticks, { kind: "cursor" }, 5)).toEqual([2]);
    expect(selectTicks([3, 4], { kind: "cursor" }, 1)).toEqual([]);
  });

  it("takes the ticks up to the cursor, or the last few of them", () => {
    expect(selectTicks(ticks, { kind: "upto" }, 5)).toEqual([0, 1, 2]);
    expect(selectTicks(ticks, { kind: "last", n: 2 }, 5)).toEqual([1, 2]);
  });

  it("takes all, or those chosen, whatever the cursor", () => {
    expect(selectTicks(ticks, { kind: "all" }, 0)).toEqual([0, 1, 2, 3, 4]);
    expect(selectTicks(ticks, { kind: "ticks", expr: "0, 4-7" }, 0)).toEqual([0, 2, 3]);
  });

  it("without a cursor uses the latest tick", () => {
    expect(selectTicks(ticks, { kind: "cursor" }, null)).toEqual([4]);
    expect(selectTicks(ticks, { kind: "upto" }, null)).toEqual([0, 1, 2, 3, 4]);
  });

  it("reads lists, ranges and steps, and says what it cannot read", () => {
    const match = parseTicks("1, 10-20, 100-200:50");
    expect([1, 2, 10, 20, 21, 100, 125, 150, 200].filter((t) => match(t))).toEqual([1, 10, 20, 100, 150, 200]);
    expect(() => parseTicks("5-")).toThrow("5-");
    expect(() => parseTicks("1-9:0")).toThrow();
    expect(() => parseTicks("")).toThrow();
    expect(selectTicks(ticks, { kind: "ticks", expr: "oops" }, 0)).toEqual([]);
  });

  it("takes messages without a tick as given before all ticks", () => {
    expect(selectTicks([null, 0, 2], { kind: "upto" }, 1)).toEqual([0, 1]);
    expect(selectTicks([null, 0, 2], { kind: "ticks", expr: "0-9" }, 1)).toEqual([1, 2]);
  });

  it("names a scope", () => {
    expect(scopeLabel({ kind: "last", n: 5 })).toBe("last 5 messages");
  });
});

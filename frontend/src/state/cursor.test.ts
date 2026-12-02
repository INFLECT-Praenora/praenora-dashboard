import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/v0.2.0-events.json";
import type { Summary } from "../api/types";
import { activeAt, positions, posOfTick } from "./cursor";

const summary = fixture.final as unknown as Summary;

describe("cursor positions", () => {
  it("lists every invocation in tick then schedule order", () => {
    const list = positions(summary);
    expect(list).toHaveLength(24);
    expect(list[0]).toEqual({ tick: 0, step: "estimate" });
    expect(list[1]).toEqual({ tick: 0, step: "predict" });
    expect(list[2]).toEqual({ tick: 1, step: "estimate" });
    expect(list[23]).toEqual({ tick: 11, step: "predict" });
  });

  it("finds the position of a tick and what is active at a position", () => {
    expect(posOfTick(summary, 5)).toBe(10);
    expect(posOfTick(summary, 99)).toBe(23);
    expect(activeAt(summary, 3)).toEqual({ tick: 1, step: "predict" });
    expect(activeAt(summary, -4)).toEqual({ tick: 0, step: "estimate" });
    expect(activeAt({ ...summary, ticks: [] }, 0)).toBeNull();
  });
});

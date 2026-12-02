import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/v0.2.0-events.json";
import type { Summary } from "../api/types";
import { cursorOnHello, focusOf, lastCompletedTick } from "./store";
import { positions } from "./cursor";

const final = fixture.final as unknown as Summary;

describe("focusOf", () => {
  it("follows the cursor in replay", () => {
    expect(focusOf(final, "paused", 5, false)).toEqual({
      tick: 2,
      step: "predict",
      dataTick: 2,
      executing: false,
    });
  });

  it("shows the executing step and the last completed tick when live", () => {
    const running: Summary = { ...final, active: { phase: "tick", tick: 12, step: "estimate" } };
    expect(focusOf(running, "live", 0, true)).toEqual({
      tick: 12,
      step: "estimate",
      dataTick: 11,
      executing: true,
    });
    expect(lastCompletedTick({ ...final, ticks: [] })).toBeNull();
  });
});

describe("cursorOnHello", () => {
  const cursor = { mode: "playing" as const, pos: 3, speed: 10 };
  const last = positions(final).length - 1;

  it("opens a finished run paused at its end, so panels show the final state", () => {
    expect(cursorOnHello(final, false, cursor)).toEqual({ mode: "paused", pos: last, speed: 10 });
  });

  it("follows a live run", () => {
    expect(cursorOnHello(final, true, cursor)).toEqual({ mode: "live", pos: last, speed: 10 });
  });
});

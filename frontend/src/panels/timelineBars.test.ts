import { describe, expect, it } from "vitest";
import type { Span, TimingProfile } from "../api/types";
import { SERIES } from "../components/theme";
import { fromProfile } from "./timelineBars";

const span = (name: string, ts_us: number, dur_us: number, tid: number, args: Record<string, unknown> = {}): Span => ({
  name, cat: "praenora", ts_us, dur_us, pid: 1, tid, args,
});

const profile: TimingProfile = {
  tracks: [
    { pid: 1, tid: 1, name: "run", sort_index: 0 },
    { pid: 1, tid: 2, name: "estimate", sort_index: 1 },
  ],
  spans: [
    span("run", 0, 10_000, 1),
    span("tick", 9_000, 300, 1, { tick: 1 }),
    span("tick", 9_400, 300, 1, { tick: 2 }),
    span("call", 9_050, 50, 2, { step: "estimate" }),
    span("call", 9_450, 50, 2, { step: "estimate" }),
  ],
};

describe("fromProfile", () => {
  it("clips spans to the selected ticks, so a run-wide span does not stretch the axis", () => {
    const { lanes, bars, origin } = fromProfile(profile, ["estimate"], 1, 2);
    expect(lanes).toEqual(["run", "estimate"]);
    expect(origin).toBe(9_000);
    const run = bars.find((b) => b.name === "run")!;
    expect([run.start, run.end]).toEqual([9_000, 9_700]);
    expect(Math.max(...bars.map((b) => b.end))).toBe(9_700);
    expect(bars.filter((b) => b.name === "tick").map((b) => b.depth)).toEqual([1, 1]);
  });

  it("colors a module-process lane's spans by the step its track is named for", () => {
    const withModules: TimingProfile = {
      tracks: [
        { pid: 1, tid: 1, name: "praenora:run", sort_index: 0 },
        { pid: 1, tid: 2, name: "praenora:estimate", sort_index: 1 },
        { pid: 1, tid: 3, name: "praenora:predict", sort_index: 2 },
      ],
      spans: [
        span("tick", 9_000, 300, 1, { tick: 1 }),
        span("open", 9_010, 10, 1),
        span("module", 9_050, 50, 2, { call: "step", tick: 1 }),
        span("module", 9_150, 50, 3, { call: "step", tick: 1 }),
      ],
    };
    const color = (name: string, lane: number) =>
      fromProfile(withModules, ["estimate", "predict"], 1, 1).bars.find((b) => b.name === name && b.lane === lane)!.color;
    expect(color("module", 1)).toBe(SERIES[0]);
    expect(color("module", 2)).toBe(SERIES[1]);
    expect(color("open", 0)).toBe(SERIES[5]);
  });

  it("returns nothing when no tick is in range", () => {
    expect(fromProfile(profile, ["estimate"], 5, 6).bars).toEqual([]);
  });
});

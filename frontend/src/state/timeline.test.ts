import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/v0.2.0-events.json";
import type { RunEvent, Summary } from "../api/types";
import { applyEvents } from "./timeline";

describe("applyEvents", () => {
  it("rebuilds the server's summary from the published events", () => {
    const initial = fixture.initial as unknown as Summary;
    const events = fixture.events as unknown as RunEvent[];
    const final = fixture.final as unknown as Summary;
    let summary = initial;
    for (let i = 0; i < events.length; i += 7) summary = applyEvents(summary, events.slice(i, i + 7));
    expect(summary.ticks).toEqual(final.ticks);
    expect(summary.steps).toEqual(final.steps);
    expect(summary.state).toBe(final.state);
    expect(summary.active).toEqual(final.active);
    expect(summary.log_count).toBe(final.log_count);
    expect(summary.message_count).toBe(final.message_count);
    expect(summary.status).toEqual(final.status);
    expect(summary.started_at).toBe(final.started_at);
  });

  it("keeps a 0 ns duration as the step's minimum", () => {
    const initial = fixture.initial as unknown as Summary;
    const events: RunEvent[] = [0, 5, 3].map((duration_ns, tick) => ({
      kind: "invocation", tick, step: "estimate", duration_ns, end_ns: 9, rel_end_ns: 9,
    }));
    const { min_ns, max_ns } = applyEvents(initial, events).steps.estimate;
    expect([min_ns, max_ns]).toEqual([0, 5]);
  });

  it("does not mutate the summary it was given", () => {
    const initial = fixture.initial as unknown as Summary;
    const before = JSON.stringify(initial);
    applyEvents(initial, fixture.events as unknown as RunEvent[]);
    expect(JSON.stringify(initial)).toBe(before);
  });
});

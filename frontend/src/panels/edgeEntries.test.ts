import { describe, expect, it } from "vitest";
import type { GraphEdge, TraceEntry } from "../api/types";
import { edgeEntries, sourceOf } from "./edgeEntries";

const edge = (source: string, source_port: string, target: string, target_port: string): GraphEdge => ({ id: "e", source, source_port, target, target_port, delay: 0 });
const entry = (direction: "in" | "out", step: string, port: string): TraceEntry => ({
  idx: 0, offset: 0, length: 1, tick: 0, step, direction, port, phase: null, type: "t", source: null,
});

describe("the messages of a connection", () => {
  const out = entry("out", "estimate", "state");
  const into = entry("in", "predict", "state");

  it("are those its target took", () => {
    expect(edgeEntries([out, into, entry("in", "predict", "other")], edge("estimate", "state", "predict", "state"))).toEqual([into]);
  });

  it("are those its source gave when it ends at an output, or when only outputs were recorded", () => {
    expect(edgeEntries([out, into], edge("estimate", "state", "outputs.state", "state"))).toEqual([out]);
    expect(edgeEntries([out], edge("estimate", "state", "predict", "state"))).toEqual([out]);
  });

  it("have the source that streams are named by", () => {
    expect(sourceOf(edge("estimate", "state", "predict", "state"))).toBe("estimate.state");
    expect(sourceOf(edge("inputs.observations", "observations", "estimate", "observations"))).toBe("inputs.observations");
  });
});

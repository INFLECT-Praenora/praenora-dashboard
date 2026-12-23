import type { GraphEdge, TraceEntry } from "../api/types";

/** The source of a connection's messages, as message streams are named. */
export function sourceOf(edge: Pick<GraphEdge, "source" | "source_port">): string {
  return edge.source.startsWith("inputs.") ? edge.source : `${edge.source}.${edge.source_port}`;
}

/** A connection's messages: those its target took or, where none were recorded, its source gave. */
export function edgeEntries(entries: TraceEntry[], edge: GraphEdge): TraceEntry[] {
  const taken = entries.filter((e) => e.direction === "in" && e.step === edge.target && e.port === edge.target_port);
  if (taken.length > 0) return taken;
  return entries.filter((e) => e.direction === "out" && `${e.step}.${e.port}` === sourceOf(edge));
}

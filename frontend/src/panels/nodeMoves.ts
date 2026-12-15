import type { NodeChange } from "@xyflow/react";

export type Positions = Record<string, { x: number; y: number }>;

/** Folds the position changes of a drag into the moved positions; other changes are ignored. */
export function applyMoves(moved: Positions, changes: Iterable<NodeChange>): Positions {
  let next = moved;
  for (const c of changes) {
    if (c.type === "position" && c.position) {
      if (next === moved) next = { ...moved };
      next[c.id] = c.position;
    }
  }
  return next;
}

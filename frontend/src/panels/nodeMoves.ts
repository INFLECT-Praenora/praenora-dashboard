// Moved node positions of the Workflow panel, kept by workflow in the panel's parameters.
import type { NodeChange } from "@xyflow/react";
import type { WorkflowGraph } from "../api/types";

export type Positions = Record<string, { x: number; y: number }>;

/** Moved positions by workflow (`workflowKey`), least recently saved first. */
export type WorkflowMoves = Record<string, Positions>;

/** The most workflows whose moves are kept; the least recently saved go first. */
export const MAX_WORKFLOWS = 100;

export function workflowKey(graph: WorkflowGraph): string {
  return `${graph.workflow.name}@${graph.workflow.version}`;
}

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

/** Whether the changes end a move (the drop of a drag), rather than continue a drag. */
export function settled(changes: Iterable<NodeChange>): boolean {
  for (const c of changes) if (c.type === "position" && c.dragging !== true) return true;
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The well-formed saved moves of a workflow; parameters may come from any layout or file. */
export function movesOf(saved: unknown, key: string): Positions {
  const moves: Positions = {};
  const entries = isRecord(saved) ? saved[key] : undefined;
  if (!isRecord(entries)) return moves;
  for (const [id, p] of Object.entries(entries)) {
    if (isRecord(p) && Number.isFinite(p.x) && Number.isFinite(p.y)) moves[id] = { x: p.x as number, y: p.y as number };
  }
  return moves;
}

/** The moves of the layout's nodes that are off their automatic position. */
export function keepMoved(moved: Positions, layout: Positions): Positions {
  const kept: Positions = {};
  for (const [id, p] of Object.entries(moved)) {
    if (!Object.hasOwn(layout, id)) continue;
    const auto = layout[id];
    if (auto.x !== p.x || auto.y !== p.y) kept[id] = p;
  }
  return kept;
}

/** The saved moves with a workflow's replaced (removed when empty), keeping the most recent. */
export function withMoves(saved: unknown, key: string, moves: Positions): WorkflowMoves {
  const all = isRecord(saved) ? ({ ...saved } as WorkflowMoves) : {};
  delete all[key];
  if (Object.keys(moves).length > 0) all[key] = moves;
  const keys = Object.keys(all);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_WORKFLOWS))) delete all[old];
  return all;
}

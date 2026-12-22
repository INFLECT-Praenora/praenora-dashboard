import type { NodeChange } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { WorkflowGraph } from "../api/types";
import {
  keepMoved,
  MAX_WORKFLOWS,
  movesOf,
  settled,
  withMoves,
  workflowKey,
  type Positions,
  type WorkflowMoves,
} from "./nodeMoves";

const at = (x: number, y: number) => ({ x, y });

describe("nodeMoves", () => {
  it("names a workflow by its name and version", () => {
    const graph = { workflow: { name: "a.b", version: "0.1.0" }, schedule: [], nodes: [], edges: [] } as WorkflowGraph;
    expect(workflowKey(graph)).toBe("a.b@0.1.0");
  });

  it("tells a settled move from one still being dragged", () => {
    const move = (dragging?: boolean): NodeChange[] => [{ id: "a", type: "position", position: at(1, 2), dragging }];
    expect(settled(move(true))).toBe(false);
    expect(settled(move(false))).toBe(true);
    expect(settled(move())).toBe(true);
    expect(settled([{ id: "a", type: "select", selected: true }])).toBe(false);
  });

  it("reads a workflow's saved moves, keeping only well-formed positions", () => {
    expect(movesOf({ w: { a: at(1, 2) } }, "w")).toEqual({ a: at(1, 2) });
    for (const saved of [undefined, null, [], "x", 3, { w: "x" }, { w: [] }, { w: null }]) {
      expect(movesOf(saved, "w")).toEqual({});
    }
    const mixed = { w: { a: null, b: { x: "1", y: 2 }, c: { x: NaN, y: 0 }, d: { x: Infinity, y: 0 }, e: at(3, 4) } };
    expect(movesOf(mixed, "w")).toEqual({ e: at(3, 4) });
    const extra = movesOf({ w: { a: { x: 1, y: 2, z: 9 } } }, "w");
    expect(extra).toEqual({ a: at(1, 2) });
    expect(extra.a).not.toHaveProperty("z");
  });

  it("keeps only the nodes of the layout moved off their automatic position", () => {
    const moved = { a: at(0, 0), b: at(5, 5), gone: at(1, 1) };
    expect(keepMoved(moved, { a: at(0, 0), b: at(0, 0) })).toEqual({ b: at(5, 5) });
  });

  it("drops a node the layout lacks even when objects inherit its name", () => {
    expect(keepMoved({ constructor: at(1, 1) } as unknown as Positions, { a: at(0, 0) })).toEqual({});
  });

  it("saves a workflow's moves among the others, most recent last", () => {
    expect(withMoves(undefined, "w", { a: at(1, 1) })).toEqual({ w: { a: at(1, 1) } });
    expect(withMoves("junk", "w", { a: at(1, 1) })).toEqual({ w: { a: at(1, 1) } });
    const saved = { w: { a: at(1, 1) }, v: { b: at(2, 2) } };
    expect(withMoves(saved, "w", {})).toEqual({ v: { b: at(2, 2) } });
    expect(Object.keys(withMoves(saved, "w", { a: at(3, 3) }))).toEqual(["v", "w"]);
  });

  it(`keeps the ${MAX_WORKFLOWS} most recently saved workflows`, () => {
    const saved: WorkflowMoves = {};
    for (let i = 0; i < MAX_WORKFLOWS; i++) saved[`k${i}`] = { a: at(i, i) };
    const before = structuredClone(saved);
    const next = withMoves(saved, "new", { a: at(1, 1) });
    const keys = Object.keys(next);
    expect(keys).toHaveLength(MAX_WORKFLOWS);
    expect(keys).not.toContain("k0");
    expect(keys.at(-1)).toBe("new");
    expect(saved).toEqual(before);

    const again = Object.keys(withMoves(saved, "k0", { a: at(2, 2) }));
    expect(again).toHaveLength(MAX_WORKFLOWS);
    expect(again.at(0)).toBe("k1");
    expect(again.at(-1)).toBe("k0");
  });
});

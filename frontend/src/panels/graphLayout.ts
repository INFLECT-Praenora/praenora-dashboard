// Lay a workflow graph out left to right with ELK, ports fixed on the node sides.
import ELK from "elkjs/lib/elk.bundled.js";
import type { WorkflowGraph } from "../api/types";

export const NODE_WIDTH = 210;
const HEADER = 44;
const PORT_ROW = 20;

export function nodeHeight(ins: number, outs: number): number {
  return HEADER + PORT_ROW * Math.max(1, ins, outs) + 8;
}

export function portY(index: number): number {
  return HEADER + PORT_ROW * index + PORT_ROW / 2;
}

const elk = new ELK();

export async function layoutGraph(graph: WorkflowGraph): Promise<Record<string, { x: number; y: number }>> {
  const result = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.layered.spacing.nodeNodeBetweenLayers": "90",
      "elk.spacing.nodeNode": "40",
      "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP",
      "elk.edgeRouting": "SPLINES",
    },
    children: graph.nodes.map((n) => ({
      id: n.id,
      width: NODE_WIDTH,
      height: nodeHeight(n.ports_in.length, n.ports_out.length),
      layoutOptions: { "elk.portConstraints": "FIXED_POS" },
      ports: [
        ...n.ports_in.map((p, i) => ({
          id: `${n.id}::in::${p.name}`,
          x: 0,
          y: portY(i),
          width: 1,
          height: 1,
          layoutOptions: { "elk.port.side": "WEST" },
        })),
        ...n.ports_out.map((p, i) => ({
          id: `${n.id}::out::${p.name}`,
          x: NODE_WIDTH,
          y: portY(i),
          width: 1,
          height: 1,
          layoutOptions: { "elk.port.side": "EAST" },
        })),
      ],
    })),
    edges: graph.edges.map((e) => ({
      id: e.id,
      sources: [`${e.source}::out::${e.source_port}`],
      targets: [`${e.target}::in::${e.target_port}`],
    })),
  });
  const positions: Record<string, { x: number; y: number }> = {};
  for (const child of result.children ?? []) positions[child.id] = { x: child.x ?? 0, y: child.y ?? 0 };
  return positions;
}

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { NodeChange } from "@xyflow/react";
import type { IDockviewPanelProps } from "dockview-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowGraph } from "../api/types";
import { useStore } from "../state/store";
import { GraphPanel } from "./GraphPanel";

interface FlowProps {
  nodes: { id: string; position: { x: number; y: number } }[];
  onNodesChange?: (changes: NodeChange[]) => void;
}

const flow = vi.hoisted(() => ({ props: null as FlowProps | null }));

// React Flow measures the DOM, which jsdom cannot do: a stand-in that shows each node's position.
vi.mock("@xyflow/react", async () => {
  const { createElement } = await import("react");
  return {
    ReactFlow: (props: FlowProps) => {
      flow.props = props;
      return createElement(
        "div",
        null,
        props.nodes.map((n) =>
          createElement("span", { key: n.id, "data-testid": `node-${n.id}` }, `${n.position.x},${n.position.y}`),
        ),
      );
    },
    Background: () => null,
    Controls: () => null,
    Handle: () => null,
    MarkerType: { ArrowClosed: "arrowclosed" },
    Position: { Left: "left", Right: "right" },
  };
});

vi.mock("./graphLayout", () => ({
  layoutGraph: vi.fn(async () => ({ estimate: { x: 0, y: 0 }, predict: { x: 300, y: 0 } })),
  NODE_WIDTH: 210,
  nodeHeight: () => 100,
  portY: () => 10,
}));

const step = (id: string) => ({ id, kind: "step" as const, label: id, ports_in: [], ports_out: [] });

const graph: WorkflowGraph = {
  workflow: { name: "example.estimate-predict", version: "0.1.0" },
  schedule: ["estimate", "predict"],
  nodes: [step("estimate"), step("predict")],
  edges: [],
};

const panelProps = {
  api: { updateParameters: vi.fn() },
  params: {},
} as unknown as IDockviewPanelProps<{ showTypes: boolean }>;

const text = (id: string) => screen.getByTestId(`node-${id}`).textContent;

describe("GraphPanel", () => {
  beforeEach(() => {
    flow.props = null;
    useStore.setState({ graph, summary: null, selection: null });
  });
  afterEach(cleanup);

  it("moves a dragged node and leaves the others where the layout put them", async () => {
    render(<GraphPanel {...panelProps} />);
    await screen.findByTestId("node-estimate");
    expect(text("estimate")).toBe("0,0");

    act(() => {
      flow.props?.onNodesChange?.([{ id: "estimate", type: "position", position: { x: 40, y: 25 }, dragging: true }]);
    });

    expect(text("estimate")).toBe("40,25");
    expect(text("predict")).toBe("300,0");
  });

  it("forgets the moves when another workflow is shown", async () => {
    render(<GraphPanel {...panelProps} />);
    await screen.findByTestId("node-estimate");
    act(() => {
      flow.props?.onNodesChange?.([{ id: "estimate", type: "position", position: { x: 40, y: 25 }, dragging: true }]);
    });
    expect(text("estimate")).toBe("40,25");

    act(() => useStore.setState({ graph: { ...graph, workflow: { name: "other", version: "0.1.0" } } }));

    await waitFor(() => expect(text("estimate")).toBe("0,0"));
  });
});

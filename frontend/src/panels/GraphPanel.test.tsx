import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { NodeChange } from "@xyflow/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkflowGraph } from "../api/types";
import { useStore } from "../state/store";
import { GraphPanel } from "./GraphPanel";

interface FlowProps {
  nodes: { id: string; position: { x: number; y: number } }[];
  onNodesChange?: (changes: NodeChange[]) => void;
  edgesFocusable?: boolean;
  selectionKeyCode?: string | null;
}

const flow = vi.hoisted(() => ({ props: null as FlowProps | null, mounts: 0 }));

// React Flow measures the DOM, which jsdom cannot do: a stand-in that shows each node's position.
vi.mock("@xyflow/react", async () => {
  const { createElement, useEffect } = await import("react");
  return {
    ReactFlow: (props: FlowProps) => {
      flow.props = props;
      useEffect(() => {
        flow.mounts += 1;
      }, []);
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

const KEY = "example.estimate-predict@0.1.0";
const other: WorkflowGraph = { ...graph, workflow: { name: "other", version: "0.1.0" } };

type Props = ComponentProps<typeof GraphPanel>;

function panelProps(params: Record<string, unknown> = {}): Props {
  return { api: { updateParameters: vi.fn() }, params } as unknown as Props;
}

/** The last parameters the panel gave dockview. */
function saved(props: Props): unknown {
  const calls = vi.mocked(props.api.updateParameters).mock.calls;
  return calls.at(-1)?.[0];
}

const text = (id: string) => screen.getByTestId(`node-${id}`).textContent;
const at = (x: number, y: number) => ({ x, y });
const move = (id: string, position: { x: number; y: number }, dragging: boolean): NodeChange =>
  ({ id, type: "position", position, dragging });
const change = (...changes: NodeChange[]) => act(() => flow.props?.onNodesChange?.(changes));

async function shown(props: Props) {
  render(<GraphPanel {...props} />);
  await screen.findByTestId("node-estimate");
}

describe("GraphPanel", () => {
  beforeEach(() => {
    flow.props = null;
    flow.mounts = 0;
    useStore.setState({ graph, summary: null, selection: null });
  });
  afterEach(cleanup);

  it("moves a dragged node and leaves the others where the layout put them", async () => {
    await shown(panelProps());
    expect(text("estimate")).toBe("0,0");

    change(move("estimate", at(40, 25), true));

    expect(text("estimate")).toBe("40,25");
    expect(text("predict")).toBe("300,0");
  });

  it("keeps a drag in the panel parameters once it is dropped", async () => {
    const props = panelProps();
    await shown(props);

    change(move("estimate", at(40, 25), true));
    expect(props.api.updateParameters).not.toHaveBeenCalled();

    change(move("estimate", at(40, 25), false));
    expect(saved(props)).toEqual({ showTypes: false, positions: { [KEY]: { estimate: at(40, 25) } } });
    expect(text("estimate")).toBe("40,25");
  });

  it("keeps a move that settles without a drag before it", async () => {
    const props = panelProps();
    await shown(props);

    change(move("estimate", at(5, 0), false));

    expect(saved(props)).toEqual({ showTypes: false, positions: { [KEY]: { estimate: at(5, 0) } } });
  });

  it("keeps every node of a settled change", async () => {
    const props = panelProps();
    await shown(props);

    change(move("estimate", at(40, 25), false), move("predict", at(340, 25), false));

    expect(saved(props)).toEqual({
      showTypes: false,
      positions: { [KEY]: { estimate: at(40, 25), predict: at(340, 25) } },
    });
  });

  it("restores the saved positions of the workflow shown", async () => {
    await shown(panelProps({ positions: { [KEY]: { predict: at(500, 80) } } }));

    await waitFor(() => expect(text("predict")).toBe("500,80"));
    expect(text("estimate")).toBe("0,0");
  });

  it("keeps each workflow's moves apart", async () => {
    await shown(panelProps({ positions: { [KEY]: { estimate: at(40, 25) } } }));
    await waitFor(() => expect(text("estimate")).toBe("40,25"));

    act(() => useStore.setState({ graph: other }));
    await waitFor(() => expect(text("estimate")).toBe("0,0"));

    act(() => useStore.setState({ graph: { ...graph } }));
    await waitFor(() => expect(text("estimate")).toBe("40,25"));
  });

  it("shows the saved positions again when the run is selected again", async () => {
    await shown(panelProps());
    change(move("estimate", at(40, 25), false));

    act(() => useStore.setState({ graph: null }));
    act(() => useStore.setState({ graph: { ...graph } }));

    await waitFor(() => expect(text("estimate")).toBe("40,25"));
  });

  it("forgets a drag left unfinished when the graph changes", async () => {
    await shown(panelProps());
    change(move("estimate", at(40, 25), true));

    act(() => useStore.setState({ graph: other }));
    await screen.findByTestId("node-estimate");
    expect(text("estimate")).toBe("0,0");
    act(() => useStore.setState({ graph: { ...graph } }));

    await waitFor(() => expect(text("estimate")).toBe("0,0"));
  });

  it("ignores malformed saved positions", async () => {
    await shown(panelProps({ positions: { [KEY]: { estimate: null, predict: { x: "a", y: 0 } } } }));

    expect(text("estimate")).toBe("0,0");
    expect(text("predict")).toBe("300,0");
  });

  it.each([[null], [[]], ["x"]])("ignores a malformed positions parameter (%j)", async (positions) => {
    const props = panelProps({ positions });
    await shown(props);
    expect(text("estimate")).toBe("0,0");
    expect(text("predict")).toBe("300,0");

    change(move("estimate", at(40, 25), false));

    expect(saved(props)).toEqual({ showTypes: false, positions: { [KEY]: { estimate: at(40, 25) } } });
  });

  it("does not keep a node dropped back on its automatic position", async () => {
    const props = panelProps();
    await shown(props);

    change(move("predict", at(10, 10), true));
    change(move("predict", at(300, 0), false));

    expect(saved(props)).toEqual({ showTypes: false, positions: {} });
  });

  it("drops positions of nodes the workflow no longer has", async () => {
    const props = panelProps({ positions: { [KEY]: { estimate: at(40, 25), removed: at(1, 1) } } });
    await shown(props);

    change(move("predict", at(350, 20), false));

    expect(saved(props)).toEqual({
      showTypes: false,
      positions: { [KEY]: { estimate: at(40, 25), predict: at(350, 20) } },
    });
  });

  it("resets the positions of the workflow shown", async () => {
    const elsewhere = { "other@0.1.0": { x: at(1, 1) } };
    const props = panelProps({ positions: { ...elsewhere, [KEY]: { estimate: at(40, 25) } } });
    await shown(props);
    await waitFor(() => expect(text("estimate")).toBe("40,25"));
    const mounts = flow.mounts;

    fireEvent.click(screen.getByRole("button", { name: "reset positions" }));

    await waitFor(() => expect(text("estimate")).toBe("0,0"));
    expect(flow.mounts).toBe(mounts + 1); // a new React Flow fits the view to the boxes
    expect(saved(props)).toEqual({ showTypes: false, positions: elsewhere });
    expect(screen.queryByRole("button", { name: "reset positions" })).toBeNull();
  });

  it("offers neither keyboard focus of the edges nor a selection box, which would do nothing", async () => {
    await shown(panelProps());
    expect(flow.props?.edgesFocusable).toBe(false);
    expect(flow.props?.selectionKeyCode).toBeNull();
  });

  it("offers the reset only once a drag is dropped, so the toolbar never changes under the pointer", async () => {
    await shown(panelProps());

    change(move("estimate", at(40, 25), true));
    expect(screen.queryByRole("button", { name: "reset positions" })).toBeNull();

    change(move("estimate", at(40, 25), false));
    expect(screen.getByRole("button", { name: "reset positions" })).toBeTruthy();
  });

  it.each([
    ["no moves", {}],
    ["moves only of nodes the workflow does not have", { positions: { [KEY]: { removed: at(1, 1) } } }],
  ])("offers no reset with %s", async (_, params) => {
    await shown(panelProps(params));
    expect(screen.queryByRole("button", { name: "reset positions" })).toBeNull();
  });
});

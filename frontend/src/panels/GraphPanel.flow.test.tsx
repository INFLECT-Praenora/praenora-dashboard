import { cleanup, render, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkflowGraph } from "../api/types";
import { useStore } from "../state/store";
import { GraphPanel } from "./GraphPanel";

// With the real React Flow (GraphPanel.test.tsx has a stand-in for it).

vi.mock("./graphLayout", async (original) => ({
  ...(await original<object>()),
  layoutGraph: async () => ({ estimate: { x: 0, y: 0 }, predict: { x: 300, y: 0 } }),
}));

const step = (id: string) => ({ id, kind: "step" as const, label: id, ports_in: [], ports_out: [] });

const graph: WorkflowGraph = {
  workflow: { name: "example.estimate-predict", version: "0.1.0" },
  schedule: ["estimate", "predict"],
  nodes: [step("estimate"), step("predict")],
  edges: [],
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  useStore.setState({ graph, summary: null, selection: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("promises no keyboard control of the boxes, since the panel has none", async () => {
  const props = { api: { updateParameters: vi.fn() }, params: {} } as unknown as ComponentProps<typeof GraphPanel>;
  const { container } = render(<GraphPanel {...props} />);
  await waitFor(() => expect(container.querySelectorAll(".react-flow__node")).toHaveLength(2));

  for (const box of container.querySelectorAll(".react-flow__node")) {
    expect(box.getAttribute("tabindex")).toBeNull();
    expect(box.getAttribute("aria-describedby")).toBeNull();
  }
});

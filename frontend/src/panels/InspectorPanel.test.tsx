import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { TraceEntry, WorkflowGraph } from "../api/types";
import { emptySummary, useStore } from "../state/store";
import { newPlot } from "../viz/doc";
import { InspectorPanel } from "./InspectorPanel";

type Props = ComponentProps<typeof InspectorPanel>;

const out: TraceEntry = { idx: 0, offset: 0, length: 1, tick: 0, step: "estimate", direction: "out", port: "state", phase: null, type: "t", source: "estimate.state" };
const graph: WorkflowGraph = {
  workflow: { name: "w", version: "1" }, schedule: ["estimate", "predict"], nodes: [],
  edges: [{ id: "e0", source: "estimate", source_port: "state", target: "predict", target_port: "state", delay: 0 }],
};

function show(panels: Array<{ id: string; component: string; params?: object }> = []) {
  vi.spyOn(api, "messages").mockResolvedValue([out]);
  vi.spyOn(api, "message").mockResolvedValue({ tick: 0, step: "estimate", envelope: { data: { a: 1 } } } as never);
  const tick = { tick: 0, logical_time: null, duration_ns: 1, rel_end_ns: null, invocations: [] };
  useStore.setState({ runId: "r", graph, summary: { ...emptySummary(), ticks: [tick], message_count: 1 }, cursor: { mode: "paused", pos: 0, speed: 1 } });
  const containerApi = { addPanel: vi.fn(), panels: panels.map((p) => ({ id: p.id, params: p.params, view: { contentComponent: p.component } })), removePanel: vi.fn() };
  render(<InspectorPanel {...({ api: { updateParameters: vi.fn() }, params: {}, containerApi } as unknown as Props)} />);
  return containerApi;
}

afterEach(() => {
  cleanup();
  useStore.setState({ runId: null, summary: null, graph: null, selection: null });
  vi.restoreAllMocks();
});

describe("the Data panel", () => {
  it("shows the recorded output of a connection whose taking was not recorded", async () => {
    useStore.setState({ selection: { kind: "edge", id: "e0" } });
    show();
    expect(await screen.findByText("estimate.state")).toBeTruthy();
  });

  it("opens the plots of a message's source, beside the plots there are", async () => {
    const dock = show([{ id: "graph", component: "graph" }, { id: "plot-1", component: "plot" }]);
    fireEvent.click(await screen.findByRole("button", { name: "Plot" }));
    expect(dock.addPanel).toHaveBeenCalledWith(
      expect.objectContaining({ component: "plot", title: "Plot", params: { focus: "estimate.state" }, position: { referencePanel: "plot-1", direction: "within" } }),
    );
  });

  it("puts them in the place of a gallery that is open", async () => {
    const plot = { layers: [] };
    const dock = show([{ id: "plot-1", component: "plot", params: { plot } }, { id: "plot-2", component: "plot", params: { focus: "other.o" } }]);
    fireEvent.click(await screen.findByRole("button", { name: "Plot" }));
    expect(dock.addPanel).toHaveBeenCalledWith(expect.objectContaining({ params: { focus: "estimate.state" }, position: { referencePanel: "plot-2", direction: "within" } }));
    expect(dock.removePanel).toHaveBeenCalledExactlyOnceWith(dock.panels[1]);
  });

  it("leaves a gallery alone that keeps changed plots", async () => {
    const plot = newPlot({ title: "changed" });
    const dock = show([{ id: "plot-1", component: "plot", params: { left: [{ plot }] } }]);
    fireEvent.click(await screen.findByRole("button", { name: "Plot" }));
    expect(dock.addPanel).toHaveBeenCalledWith(expect.objectContaining({ params: { focus: "estimate.state" } }));
    expect(dock.removePanel).not.toHaveBeenCalled();
  });

  it("opens them beside the Data panel's neighbors when there are none", async () => {
    const dock = show([{ id: "graph", component: "graph" }]);
    fireEvent.click(await screen.findByRole("button", { name: "Plot" }));
    expect(dock.addPanel).toHaveBeenCalledWith(expect.objectContaining({ position: { referencePanel: "graph", direction: "within" } }));
  });
});

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { useStore } from "../state/store";
import * as compiling from "../viz/compile";
import type { Compiled } from "../viz/compile";
import { messagesOfRun } from "../viz/runMessages";
import { chart } from "./plot/__fixtures__/chart";
import { advanced, change, field, off, open, panelProps, press, run, saved, setUp } from "./plot/__fixtures__/panel";
import { PlotPanel } from "./PlotPanel";
import { COMPONENTS } from "./registry";

vi.mock("../viz/VegaChart", () => import("./plot/__fixtures__/chart"));

setUp();

describe("the gallery", () => {
  it("offers the views that the run's messages support, and opens the one chosen", async () => {
    const props = await open("Forecast intervals");
    expect(saved(props).view).toBe("intervals");
    expect(saved(props).layers[0]).toMatchObject({ source: "predict.predictions", derive: "intervals" });
    expect(props.api.setTitle).toHaveBeenLastCalledWith("Forecast intervals");
  });

  it("shows only the views of one stream when asked for them", async () => {
    render(<PlotPanel {...panelProps({ focus: "assess.assessment" })} />);
    expect(await screen.findByText("Scores")).toBeTruthy();
    expect(screen.queryByText("Forecast intervals")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "all streams" }));
    expect(await screen.findByText("Forecast intervals")).toBeTruthy();
  });

  it("opens for parameters that hold no plot", async () => {
    render(<PlotPanel {...panelProps({ plot: { layers: "x" } })} />);
    expect(await screen.findByText("Observations over time")).toBeTruthy();
  });

  it("ignores parameters of other types than its own", async () => {
    render(<PlotPanel {...panelProps({ focus: { a: 1 }, editing: "yes", table: 3 })} />);
    expect(await screen.findByText("Observations over time")).toBeTruthy();
  });

  it("loads no messages while its tab is hidden", async () => {
    let shown = () => {};
    const props = panelProps();
    Object.assign(props.api, { isVisible: false, onDidVisibilityChange: (heard: (e: { isVisible: boolean }) => void) => ((shown = () => heard({ isVisible: true })), { dispose: () => {} }) });
    render(<PlotPanel {...props} />);
    await act(async () => {});
    expect(api.messageData).not.toHaveBeenCalled();
    act(() => shown());
    expect(await screen.findByText("Observations over time")).toBeTruthy();
  });

  it("says when a run has no messages", async () => {
    vi.mocked(api.streams).mockResolvedValue({ next: 0, streams: [] });
    render(<PlotPanel {...panelProps()} />);
    expect(await screen.findByText(/no messages/i)).toBeTruthy();
  });
});

describe("a plot", () => {
  it("follows the cursor", async () => {
    await open("Forecast trajectories");
    const at = () => new Set(chart.props!.compiled.rows.flatMap((r) => (r.k === "candidate" ? r.t : [])));
    expect(at()).toEqual(new Set([4]));
    act(() => useStore.getState().setPos(2));
    await waitFor(() => expect(at()).toEqual(new Set([2])));
    expect(chart.props!.cursorTick).toBe(2);
  });

  it("keeps the drawing while the messages of another tick load", async () => {
    await open("Forecast trajectories");
    const before = chart.props!.compiled;
    let answer = () => {};
    vi.mocked(api.messageData).mockImplementation((_, idx) => new Promise((resolve) => {
      answer = () => resolve({ messages: run.messages.filter((m) => idx.includes(m.idx)), left: [] });
    }));
    act(() => useStore.getState().setPos(1));
    await waitFor(() => expect(screen.getByText(/loading/)).toBeTruthy());
    // In the toolbar it would wrap a narrow panel's buttons, and so resize the drawing each time.
    expect(screen.getByText(/loading/).closest(".panel-toolbar")).toBeNull();
    expect(chart.props!.compiled).toBe(before);
    await act(async () => answer());
    await waitFor(() => expect(chart.props!.compiled).not.toBe(before));
  });

  it("names the tables to export by what they hold, not by the layer that draws them", async () => {
    await open("Forecast intervals");
    fireEvent.click(screen.getByRole("button", { name: "Export ▾" }));
    const names = screen.getAllByRole("button", { name: /^CSV/ }).map((b) => b.textContent);
    expect(names).toEqual(["CSV · predictions: intervals", "CSV · predictions: center", "CSV · predictions", "CSV · observations"]);
  });

  it("says why it is empty in the place of the drawing", async () => {
    const layer = { source: "no.such", table: "t", mark: "point", x: "tick" };
    render(<PlotPanel {...panelProps({ plot: { layers: [layer] } })} />);
    const said = await screen.findByText("There is nothing to draw at this tick.");
    expect(within(said.parentElement!).getByText(/no messages of no\.such/)).toBeTruthy();
    expect(screen.getAllByText(/no messages of no\.such/)).toHaveLength(1);
  });

  it("says which ticks each layer shows", async () => {
    await open("Forecast trajectories");
    expect(screen.getByText(/^Drawn from tick 4 .*ticks 0–4 \(observed\)/)).toBeTruthy();
  });

  it("draws at most as often as it can, however fast messages come", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await open("Residuals over time");
      const before = chart.props!.compiled;
      act(() => chart.props!.onDrawn(1000));
      const store = messagesOfRun(useStore.getState().runId!).messages;
      const next = () => run.streams.streams.map((s) => ({ ...s, idx: [900 + Math.round(Math.random() * 1e6)], ticks: [4], logical_times: [0], bytes: [1] }));
      const seen = new Set<Compiled>();
      vi.mocked(api.streams).mockImplementation(async () => ({ next: 1e6, streams: next() }));
      for (let i = 0; i < 20; i++) {
        await act(async () => { await store.refresh(); await vi.advanceTimersByTimeAsync(100); });
        seen.add(chart.props!.compiled);
      }
      seen.delete(before);
      expect(seen.size).toBeGreaterThan(0);
      expect(seen.size).toBeLessThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("highlights by name, for those who do not point", async () => {
    await open("Forecast trajectories");
    const row = chart.props!.compiled.rows.find((r) => r.k === "candidate")!;
    change("Highlight a candidate", row.e!);
    expect(chart.props!.highlight).toEqual({ kind: "candidate", id: row.e });
    change("Highlight a candidate", "");
    expect(chart.props!.highlight).toBeNull();
  });

  it("highlights the candidate clicked, in every plot, and lets go of it", async () => {
    await open("Forecast trajectories");
    const row = chart.props!.compiled.rows.find((r) => r.k === "candidate")!;
    act(() => chart.props!.onPick({ row, shift: false }));
    expect(chart.props!.highlight).toEqual({ kind: "candidate", id: row.e });
    render(<PlotPanel {...panelProps({ plot: { layers: [] } })} />);
    expect(chart.props!.highlight).toEqual({ kind: "candidate", id: row.e });
    act(() => chart.props!.onPick(null));
    expect(chart.props!.highlight).toBeNull();
  });

  it("moves the cursor to the tick of a mark on shift-click", async () => {
    await open("Residuals over time");
    act(() => chart.props!.onPick({ row: { L: 0, t: 1 }, shift: true }));
    expect(useStore.getState().cursor.pos).toBe(1);
    act(() => chart.props!.onPick({ row: { L: 0, k: "candidate", e: "c" }, shift: true }));
    expect(useStore.getState().cursor.pos).toBe(1);
    expect(chart.props!.highlight).toBeNull(); // this mark has no tick, and shift asks for one
  });

  it("shows and saves the rows that the layer's filters leave", async () => {
    const layer = { source: "predict.predictions", table: "predictions", mark: "point", x: "time", y: "value", ticks: { kind: "all" }, filters: [{ column: "tick", in: [2] }] };
    render(<PlotPanel {...panelProps({ plot: { title: "P", layers: [layer] }, table: true })} />);
    const of = (idx: (tick: number | null) => boolean) => run.messages.filter((m) => m.source === "predict.predictions" && idx(m.tick)).reduce((n, m) => n + (m.data as { predictions: unknown[] }).predictions.length, 0);
    expect(await screen.findByText(new RegExp(`^${of((tick) => tick === 2)} records behind the drawing$`))).toBeTruthy();
    expect(of(() => true)).toBeGreaterThan(of((tick) => tick === 2));
  });

  it("closes the menu of files with Escape", async () => {
    await open("Residuals over time");
    fireEvent.click(screen.getByRole("button", { name: "Export ▾" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "SVG picture" }), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "SVG picture" })).toBeNull();
  });

  it("is named for those who cannot see it, and says which side is shown", async () => {
    await open("Residuals over time");
    expect(chart.props!.label).toBe("Residuals over time");
    expect(screen.getByRole("button", { name: "Chart" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Table" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("does not take the dashboard down when it fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const props = panelProps();
    vi.mocked(props.api.setTitle).mockImplementationOnce(() => { throw new Error("no such thing"); });
    const Panel = COMPONENTS.plot;
    render(<Panel {...(props as never as ComponentProps<typeof Panel>)} />);
    expect(screen.getByText(/no such thing/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Observations over time")).toBeTruthy();
  });

  it("shows its data as a table, and saves it as CSV", async () => {
    await open("Observations over time", "inputs.observations");
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getAllByText("observation_id").length).toBeGreaterThan(0);
    const saved = vi.fn<(file: Blob) => string>(() => "blob:x");
    Object.assign(URL, { createObjectURL: saved, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Export ▾" }));
    fireEvent.click(screen.getByRole("button", { name: /^CSV/ }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(await saved.mock.calls[0][0].text()).toContain("observation_id");
  });
});

describe("the editor", () => {
  it("changes what a layer draws, and writes it to the layout", async () => {
    const props = await open("Residuals over time");
    advanced();
    change("Up (Y)", "observed");
    expect(saved(props).layers[0].y).toBe("observed");
    change("Mark", "histogram");
    expect(saved(props).layers[0].mark).toBe("histogram");
    await waitFor(() => expect(chart.props!.compiled.rows[0].x2).toBeDefined());
  });

  it("writes text when it is committed, not at every key", async () => {
    const props = await open("Residuals over time");
    advanced();
    const writes = vi.mocked(props.api.updateParameters).mock.calls.length;
    fireEvent.input(field("Title"), { target: { value: "My resid" } });
    expect(props.api.updateParameters).toHaveBeenCalledTimes(writes);
    change("Title", "My residuals");
    expect(saved(props).title).toBe("My residuals");
    expect(props.api.setTitle).toHaveBeenLastCalledWith("My residuals");
  });

  it("styles marks, axes and text, and goes back to the usual style", async () => {
    const props = await open("Residuals over time");
    advanced();
    change("Marker size", "11");
    change("Opacity", "0.3");
    change("Color of forecast", "#ff00ff");
    change("Text size", "16");
    change("Y minimum", "-2");
    expect(saved(props).layers[0].style).toMatchObject({ size: 121, opacity: 0.3 });
    expect(saved(props).style).toMatchObject({ fontSize: 16, colors: { forecast: "#ff00ff" } });
    expect(saved(props).y.min).toBe(-2);
    await waitFor(() => expect(chart.props!.compiled.colors.get("forecast")).toBe("#ff00ff"));
    fireEvent.click(screen.getByRole("button", { name: "Reset style" }));
    expect(saved(props).layers[0].style).toEqual({ size: 20 }); // that of the view
    expect(saved(props).style).toEqual({ fontSize: 11, grid: true, legend: true });
  });

  it("filters rows by category and by range", async () => {
    const props = await open("Residuals over time");
    advanced();
    change("Choose by", "phase");
    fireEvent.click(screen.getByLabelText("fit"));
    expect(saved(props).layers[0].filters).toEqual([{ column: "phase", notIn: ["fit"] }]);
    fireEvent.click(screen.getByRole("button", { name: "none" }));
    fireEvent.click(screen.getByLabelText("forecast"));
    expect(saved(props).layers[0].filters).toEqual([{ column: "phase", in: ["forecast"] }]);
    change("Choose by", "lead_time");
    change("lead time minimum", "1");
    expect(saved(props).layers[0].filters[1]).toEqual({ column: "lead_time", min: 1 });
    await waitFor(() => expect(chart.props!.compiled.rows.filter((r) => r.L === 0).every((r) => r.c === "forecast")).toBe(true));
  });

  it("adds, hides and removes layers", async () => {
    const props = await open("Forecast trajectories");
    advanced();
    fireEvent.click(screen.getByRole("button", { name: "Draw something else too" }));
    expect(saved(props).layers).toHaveLength(4);
    expect(new Set(saved(props).layers.map((l) => l.id)).size).toBe(4);
    fireEvent.click(screen.getByRole("button", { name: "Remove issue time (reference line)" }));
    expect(saved(props).layers.map((l) => l.name)).toEqual(["predicted", "observed", undefined]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Show observed (points)" }));
    expect(saved(props).layers[1].hidden).toBe(true);
  });

  it("draws another stream, table or computed table, with axes that it has", async () => {
    const props = await open("Forecast trajectories");
    advanced();
    change("Compute", "residuals");
    expect(saved(props).layers[0]).toMatchObject({ derive: "residuals", against: "inputs.observations", againstType: "pmp.observation-batch", x: "time", y: "residual", mark: "point" });
    change("Compare", "either");
    expect(saved(props).layers[0].options).toEqual({ phase: "either" });
    change("Data from", "assess.assessment");
    expect(saved(props).layers[0]).toMatchObject({ source: "assess.assessment", type: "pmp.assessment", table: "scores", y: "value" });
    expect(saved(props).layers[0].derive).toBeUndefined();
    expect(saved(props).layers[0]).not.toHaveProperty("options");
    expect(saved(props).layers[0]).not.toHaveProperty("againstType");
  });

  it("refuses ticks it cannot read, and says so", async () => {
    const props = await open("Forecast trajectories");
    advanced();
    change("From which ticks", "ticks");
    change("Which ticks", "1, 3-4");
    expect(saved(props).layers[0].ticks).toEqual({ kind: "ticks", expr: "1, 3-4" });
    change("Which ticks", "1; 3");
    expect(saved(props).layers[0].ticks).toEqual({ kind: "ticks", expr: "1, 3-4" });
    expect(screen.getByText(/cannot read the ticks/)).toBeTruthy();
  });

  it("shows the look a layer has, also where nothing was chosen", async () => {
    await open("Forecast intervals");
    advanced();
    expect(Number(field("Opacity").value)).toBe(0.25);
    const band = chart.props!.compiled.looks[0]!.color!;
    expect((field("Color") as HTMLInputElement).value).toBe(band);
    fireEvent.click(screen.getByRole("button", { name: /^median/ }));
    expect((field("Color") as HTMLInputElement).value).toBe(chart.props!.compiled.looks[1]!.color);
    expect(chart.props!.compiled.looks[1]!.color).not.toBe(band);
  });

  it("offers only what has an effect", async () => {
    await open("Error by candidate");
    advanced();
    // Y holds candidates, X numbers.
    for (const name of ["Y logarithmic", "Y minimum", "X categories", "X categories by value"]) expect(screen.queryByLabelText(name), name).toBeNull();
    for (const name of ["X logarithmic", "X minimum", "Y categories", "Y categories by value", "Same Y categories in every panel"]) expect(field(name), name).toBeTruthy();
    expect(screen.queryByLabelText("X to")).toBeNull(); // a statistic has none
    expect(screen.queryByLabelText("Bins")).toBeNull();
    expect(field("Most panels").getAttribute("placeholder")).toBe("12");
    change("A panel for each", "");
    expect(screen.queryByLabelText("Most panels")).toBeNull();
    expect(screen.queryByLabelText("Same Y categories in every panel")).toBeNull();
    change("Or a grid: columns by", "variable");
    expect(field("Most panels").getAttribute("placeholder")).toBe("6");
  });

  it("calls columns and layers what the settings call them", async () => {
    await open("Forecast trajectories");
    const rows = () => screen.getAllByLabelText(/^Show /).map((box) => box.getAttribute("aria-label"));
    const named = rows();
    advanced();
    expect(rows()).toEqual(named);
    const words = (name: string) => [...(field(name) as HTMLSelectElement).options].map((o) => o.textContent);
    expect(words("Across (X)")).toContain("variable (variable_id)");
    expect(words("A panel for each")).toContain("variable (variable_id)");
    expect(words("Across (X)")).toContain("value"); // called as it is
    change("Choose by", "variable_id");
    expect(screen.getByRole("group", { name: "predicted (lines)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove the choice by variable" })).toBeTruthy();
    expect(screen.queryByText("@variable")).toBeNull();
  });

  it("tells layers of one name and mark apart", async () => {
    const layer = { source: "assess.assessment", table: "scores", mark: "point", x: "tick", y: "value" };
    render(<PlotPanel {...panelProps({ plot: { layers: [{ ...layer, id: "a" }, { ...layer, id: "b" }] } })} />);
    await screen.findByTestId("chart");
    const boxes = () => screen.getAllByLabelText(/^Show /).map((box) => box.getAttribute("aria-label"));
    expect(boxes()).toEqual(["Show scores (points)", "Show scores (points) 2"]);
    advanced();
    expect(boxes()).toEqual(["Show scores (points)", "Show scores (points) 2"]);
  });

  it("says what is usual, and writes nothing for it", async () => {
    const props = await open("Forecast trajectories");
    advanced();
    change("Compute", "residuals");
    const before = saved(props);
    const chosen = (name: string) => (field(name) as HTMLSelectElement).selectedOptions[0].textContent;
    expect(chosen("Compare")).toBe("both (usual)");
    change("Compare", "fit");
    change("Compare", "");
    expect(saved(props)).toEqual(before);
    for (const check of ["only observations up to the cursor"]) {
      fireEvent.click(field(check));
      fireEvent.click(field(check));
    }
    expect(saved(props)).toEqual(before);
    change("Compute", "pit");
    expect(chosen("Compare")).toBe("forecasts, observed later (usual)");
    change("Compute", "ensemble");
    const ensemble = saved(props);
    for (const check of ["only the latest forecast of each", "One ensemble for each candidate"]) {
      fireEvent.click(field(check));
      fireEvent.click(field(check));
      expect(saved(props), check).toEqual(ensemble);
    }
  });

  it("writes columns by what they are, so that a choice can be taken back", async () => {
    await open("Forecast trajectories");
    advanced();
    const x = field("Across (X)").value;
    change("Across (X)", "tick");
    expect(off("Reset view")).toBe(false);
    change("Across (X)", x);
    expect(off("Reset view")).toBe(true);
    press("Settings");
  });

  it("speaks of records, and of the cells of a heatmap", async () => {
    await open("Residuals over time");
    advanced();
    expect(field("Combine records by")).toBeTruthy();
    change("Mark", "heatmap");
    expect(field("Several records in one cell")).toBeTruthy();
    expect(screen.queryByText(/\brows (by|behind)/i, { ignore: "label > span" })).toBeNull();
  });

  it("finds a value to filter by among many", async () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ name: `n${i}`, loss: i }));
    const stream = { source: "fit.report", type: "my.report", type_version: "1", idx: [0], ticks: [4], logical_times: [0], bytes: [10] };
    vi.mocked(api.streams).mockResolvedValue({ next: 1, streams: [stream] });
    vi.mocked(api.messageData).mockResolvedValue({ messages: [{ idx: 0, tick: 4, logical_time: 0, source: "fit.report", type: "my.report", type_version: "1", data: { rows }, diagnostics: null, cut: false, bytes: 10 }], left: [] });
    const layer = { id: "a", source: "fit.report", table: "rows", mark: "point", x: "loss", y: "loss", filters: [{ column: "name" }] };
    const props = panelProps({ plot: { layers: [layer] }});
    render(<PlotPanel {...props} />);
    await screen.findByTestId("chart");
    advanced();
    await screen.findByLabelText("n5");
    expect(screen.queryByLabelText("n199")).toBeNull();
    change("Find among the 200 values of name", "n19");
    expect(screen.queryByLabelText("n5")).toBeNull();
    fireEvent.click(screen.getByLabelText("n199"));
    expect(saved(props).layers[0].filters).toEqual([{ column: "name", notIn: ["n199"] }]);
  });

  it("stays when the plot cannot be compiled, so that it can be changed", async () => {
    const compile = vi.spyOn(compiling, "compilePlot").mockImplementation(() => { throw new Error("too much of it"); });
    render(<PlotPanel {...panelProps({ plot: { layers: [{ id: "a", source: "assess.assessment", table: "scores", mark: "point", x: "tick", y: "value" }] } })} />);
    expect(await screen.findByText(/too much of it/)).toBeTruthy();
    advanced();
    expect(field("Mark")).toBeTruthy();
    compile.mockRestore();
  });

  it("goes back to what it shows when a number is refused", async () => {
    await open("Residuals over time");
    advanced();
    change("Marker size", "");
    expect(field("Marker size").value).toBe("");
    change("Text size", "900");
    await waitFor(() => expect(field("Text size").value).toBe("32"));
    change("Text size", "901");
    await waitFor(() => expect(field("Text size").value).toBe("32"));
  });
});

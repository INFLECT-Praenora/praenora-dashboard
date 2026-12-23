import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { useStore } from "../../state/store";
import { newLayer, newPlot } from "../../viz/doc";
import * as compiling from "../../viz/compile";
import { PlotPanel } from "../PlotPanel";
import { chart } from "./__fixtures__/chart";
import { advanced, button, change, choose, describedBy, dockGroup, field, off, open, panelProps, panelSize, params, press, pressOn, run, saved, setUp, type Props } from "./__fixtures__/panel";

vi.mock("../../viz/VegaChart", () => import("./__fixtures__/chart"));

setUp();

const variables = () => screen.getByRole("group", { name: "Variables" });
const toggle = (group: string, value: string) => fireEvent.click(within(screen.getByRole("group", { name: group })).getByLabelText(value));
const key = (target: Element, name: string, more: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(target, { key: name, ctrlKey: true, ...more });
/** A key pressed where the focus is. */
const type = (name: string) => key(document.activeElement!, name);
const filters = (props: Props) => saved(props).layers.map((l) => l.filters);
const panels = () => new Set(chart.props!.compiled.rows.flatMap((r) => r.fw ?? [])).size;
const reopen = (given: Record<string, unknown>): Props => {
  cleanup();
  const props = panelProps(given);
  render(<PlotPanel {...props} />);
  return props;
};

describe("trying things out", () => {
  it("can be undone and done again, step by step", async () => {
    const props = await open("Forecast intervals");
    const opened = saved(props);
    expect(off("Undo") && off("Redo") && off("Reset view")).toBe(true);
    toggle("Variables", "x");
    const once = saved(props);
    toggle("Variables", "x");
    expect(filters(props)).toEqual(opened.layers.map((l) => l.filters));
    press("Undo");
    expect(saved(props)).toEqual(once);
    press("Undo");
    expect(saved(props)).toEqual(opened);
    expect(off("Undo")).toBe(true);
    press("Redo");
    expect(saved(props)).toEqual(once);
    toggle("Intervals", "80%");
    expect(off("Redo")).toBe(true);
  });

  it("goes back to the view it opened with in one step, which can be undone", async () => {
    const props = await open("Forecast intervals");
    const opened = saved(props);
    toggle("Variables", "x");
    toggle("Intervals", "80%");
    const changed = saved(props);
    press("Reset view");
    expect(saved(props)).toEqual(opened);
    expect(off("Reset view")).toBe(true);
    press("Undo");
    expect(saved(props)).toEqual(changed);
  });

  it("can go back to the view also after a reload, and when nobody kept what it opened with", async () => {
    const props = await open("Forecast intervals");
    const opened = saved(props);
    toggle("Variables", "x");
    const left = params(props);
    for (const given of [left, { ...left, original: undefined }, { ...left, original: "nonsense" }]) {
      const again = reopen(given);
      await screen.findByRole("group", { name: "Variables" });
      press("Reset view");
      expect(saved(again)).toEqual(opened);
    }
  });

  it("follows the keyboard, but leaves a text that is being typed alone", async () => {
    const props = await open("Forecast intervals");
    const opened = saved(props);
    toggle("Variables", "x");
    const changed = saved(props);
    key(screen.getByTestId("chart"), "z");
    expect(saved(props)).toEqual(opened);
    key(screen.getByTestId("chart"), "Z", { shiftKey: true });
    expect(saved(props)).toEqual(changed);
    key(screen.getByTestId("chart"), "z", { ctrlKey: false, metaKey: true });
    expect(saved(props)).toEqual(opened);
    key(screen.getByTestId("chart"), "y");
    expect(saved(props)).toEqual(changed);
    advanced();
    fireEvent.input(field("Title"), { target: { value: "My" } });
    key(field("Title"), "z");
    expect(saved(props)).toEqual(changed);
    change("Title", "Mine"); // committed: nothing is being typed any more
    key(field("Title"), "z");
    expect(saved(props)).toEqual(changed);
    // A field to find values in has only its own undo.
    const other = document.createElement("input");
    screen.getByTestId("chart").append(other);
    key(other, "z");
    expect(saved(props)).toEqual(changed);
  });

  it("has the keyboard once a view is opened, and after saving is given up", async () => {
    await open("Forecast intervals");
    const panel = document.querySelector(".plot-panel")!;
    expect(panel.contains(document.activeElement)).toBe(true);
    press("Save as a view…");
    press("Cancel");
    expect(document.activeElement).toBe(button("Save as a view…"));
  });

  it("still has the keyboard when what had it is gone", async () => {
    const props = await open("Forecast intervals");
    const opened = saved(props);
    advanced();
    const names = opened.layers.map((_, i) => screen.getAllByLabelText(/^Show /)[i].getAttribute("aria-label")!.slice("Show ".length));
    press(`Remove ${names[1]}`);
    expect(saved(props).layers).toHaveLength(opened.layers.length - 1);
    await act(async () => {});
    type("z");
    expect(saved(props)).toEqual(opened);
    // Moved to the first place, a layer can go no further; its button stays.
    press(`Draw ${names[1]} earlier`);
    expect(off(`Draw ${names[1]} earlier`)).toBe(true);
    expect(document.activeElement).toBe(button(`Draw ${names[1]} earlier`));
    type("z");
    expect(saved(props)).toEqual(opened);
    fireEvent.click(screen.getByText("Reference lines"));
    press("Add a line");
    const lined = saved(props);
    press("Remove line 1");
    await act(async () => {});
    type("z");
    expect(saved(props)).toEqual(lined);
  });

  it("leaves the keyboard to others", async () => {
    await open("Forecast intervals");
    const elsewhere = document.body.appendChild(document.createElement("button"));
    elsewhere.focus();
    toggle("Variables", "x");
    await act(async () => {});
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.blur();
    toggle("Variables", "x");
    await act(async () => {});
    expect(document.activeElement).toBe(document.body);
    elsewhere.remove();
  });

  it("says which view an undo goes back to, when it is another", async () => {
    await open("Forecast intervals");
    toggle("Variables", "x");
    expect(button("Undo").title).toBe("Undo (Ctrl+Z or ⌘Z)");
    press("◂ Views");
    await choose("Forecast trajectories");
    expect(button("Undo").title).toBe("Undo: back to “Forecast intervals” (Ctrl+Z or ⌘Z)");
    press("Undo");
    expect(button("Redo").title).toBe("Redo: on to “Forecast trajectories” (Ctrl+Y or ⇧⌘Z)");
    expect(button("Undo").title).toBe("Undo (Ctrl+Z or ⌘Z)");
  });

  it("does not take the keyboard when a layout opens", async () => {
    reopen({ plot: newPlot({ layers: [] }) });
    await screen.findByText("This plot has no layers.");
    expect(document.activeElement).toBe(document.body);
  });

  it("undoes what is shown while the messages of another tick load", async () => {
    const props = await open("Forecast trajectories");
    const opened = saved(props);
    let answer = () => {};
    vi.mocked(api.messageData).mockImplementation((_, idx) => new Promise((resolve) => {
      answer = () => resolve({ messages: run.messages.filter((m) => idx.includes(m.idx)), left: [] });
    }));
    act(() => useStore.getState().setPos(1));
    await screen.findByText(/loading/);
    toggle("Variables", "x");
    toggle("Variables", "y");
    await act(async () => answer());
    press("Undo");
    expect(filters(props).flat().filter((f) => f.column === "@variable").every((f) => f.notIn?.join() === "x")).toBe(true);
    press("Undo");
    expect(saved(props)).toEqual(opened);
    expect(off("Undo")).toBe(true);
  });

  it("survives going back to the views", async () => {
    const props = await open("Forecast intervals");
    toggle("Variables", "x");
    const changed = saved(props);
    press("◂ Views");
    expect(params(props).plot).toBeUndefined();
    press("Go on with Forecast intervals: predict.predictions");
    expect(saved(props)).toEqual(changed);
    expect(params(props).left).toEqual([]);
    press("◂ Views");
    await choose("Forecast trajectories");
    press("Undo");
    expect(saved(props)).toEqual(changed);
    expect(off("Reset view")).toBe(false);
  });

  it("keeps what was left behind over a reload, until it is thrown away", async () => {
    const props = await open("Forecast intervals");
    toggle("Variables", "x");
    press("◂ Views");
    const again = reopen(params(props));
    expect(await screen.findByRole("button", { name: "Go on with Forecast intervals: predict.predictions" })).toBeTruthy();
    press("Forget Forecast intervals: predict.predictions");
    // It cannot be taken back: it asks, and the keyboard is on the answer that changes nothing.
    expect(document.activeElement).toBe(button("Keep it"));
    press("Keep it");
    expect(document.activeElement).toBe(button("Forget Forecast intervals: predict.predictions"));
    press("Forget Forecast intervals: predict.predictions");
    press("Forget it");
    expect(params(again).left).toEqual([]);
    expect(screen.queryByText("Changed and not saved")).toBeNull();
    await act(async () => {});
    expect(document.activeElement).toBe(document.querySelector(".plot-gallery"));
  });

  it("tells changed plots of one view apart, the same way as more come", async () => {
    await open("Forecast intervals");
    toggle("Variables", "x");
    press("◂ Views");
    await act(async () => {});
    expect(document.activeElement).toBe(document.querySelector(".plot-gallery"));
    await choose("Forecast intervals");
    toggle("Variables", "y");
    press("◂ Views");
    const names = screen.getAllByRole("button", { name: /^Go on with/ }).map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["Go on with Forecast intervals: predict.predictions (2)", "Go on with Forecast intervals: predict.predictions"]);
    expect(button(names[0]!).textContent).toBe("Forecast intervals · predict.predictions (2)");
    expect(screen.getByText("the latest 10 are kept")).toBeTruthy();
  });

  it("keeps nothing of a plot that was not changed", async () => {
    await open("Forecast intervals");
    press("◂ Views");
    expect(screen.queryByText("Changed and not saved")).toBeNull();
  });
});

describe("the settings beside a plot", () => {
  it("open with the view, until they are closed in that panel", async () => {
    const props = await open("Forecast intervals");
    expect(variables()).toBeTruthy();
    press("Adjust");
    expect(screen.queryByRole("group", { name: "Variables" })).toBeNull();
    press("◂ Views");
    await choose("Forecast trajectories");
    expect(screen.queryByRole("group", { name: "Variables" })).toBeNull();
    press("Adjust");
    expect(variables()).toBeTruthy();
    expect(params(props).editing).toBe(true);
  });

  it("hide a variable in every layer, and say when they hide all there is", async () => {
    const props = await open("Forecast intervals");
    toggle("Variables", "x");
    await waitFor(() => expect(panels()).toBe(1));
    expect(filters(props).every((of) => of.some((f) => f.column === "@variable" && f.notIn?.includes("x")))).toBe(true);
    fireEvent.click(within(variables()).getByRole("button", { name: "none" }));
    expect(await screen.findByText("The settings hide all that there is.")).toBeTruthy();
    // They are still there, with all values, to bring them back.
    toggle("Variables", "y");
    await waitFor(() => expect(screen.queryByText("The settings hide all that there is.")).toBeNull());
  });

  it("say that all is hidden when every layer is", async () => {
    const props = await open("Scores", "assess.assessment");
    for (const layer of saved(props).layers) fireEvent.click(screen.getAllByLabelText(/^Show /)[saved(props).layers.indexOf(layer)]);
    expect(await screen.findByText("The settings hide all that there is.")).toBeTruthy();
  });

  it("change how a layer looks, with markers by their diameter", async () => {
    const props = await open("Observations over time", "inputs.observations");
    const layer = saved(props).layers.findIndex((l) => l.mark === "point");
    fireEvent.click(screen.getByRole("button", { name: /\(points\)/ }));
    change("Marker size", "12");
    expect(saved(props).layers[layer].style.size).toBe(144);
    expect(field("Marker size").value).toBe("12");
    change("Opacity", "0.5");
    expect(saved(props).layers[layer].style.opacity).toBe(0.5);
  });

  it("give layers of one name one color, here and in the full editor", async () => {
    const layers = ["line", "point"].map((mark, i) => newLayer({ id: `l${i}`, name: "observed", source: "inputs.observations", table: "observations", mark: mark as "line", x: "@time", y: "@value", ticks: { kind: "all" } }));
    const props = reopen({ plot: newPlot({ title: "T", layers }) });
    await screen.findByTestId("chart");
    const colors = () => saved(props).layers.map((l) => l.style.color);
    fireEvent.change(await screen.findByLabelText("Color of observed (points)"), { target: { value: "#ff0000" } });
    expect(colors()).toEqual(["#ff0000", "#ff0000"]);
    advanced();
    change("Color", "#00ff00");
    expect(colors()).toEqual(["#00ff00", "#00ff00"]);
  });

  it("say the value of a slider while it moves, and set it once", async () => {
    const props = await open("Observations over time", "inputs.observations");
    fireEvent.click(screen.getByRole("button", { name: /\(points\)/ }));
    const writes = vi.mocked(props.api.updateParameters).mock.calls.length;
    const slider = () => within(screen.getByRole("group", { name: "observed (points)" })).getByLabelText("Marker size");
    fireEvent.input(slider(), { target: { value: "15" } });
    expect(slider().closest("label")!.textContent).toBe("Marker size 15 px");
    expect(props.api.updateParameters).toHaveBeenCalledTimes(writes);
    fireEvent.change(slider(), { target: { value: "12" } });
    expect(slider().closest("label")!.textContent).toBe("Marker size 12 px");
    press("Undo");
    expect(slider().closest("label")!.textContent).not.toBe("Marker size 12 px");
  });

  it("offer what to color by first of all about the look", async () => {
    const props = await open("Forecast trajectories");
    const section = screen.getByText("How it looks").closest("section")!;
    const color = within(section).getByLabelText("Color by") as HTMLSelectElement;
    expect(section.querySelector("select, input")).toBe(color);
    const opened = color.value;
    change("Color by", "");
    expect(saved(props).layers[0].color).toBeUndefined();
    // What the view chose is on offer still, and taking it back leaves nothing changed.
    change("Color by", opened);
    expect(off("Reset view")).toBe(true);
  });

  it("have the arrangement open when no view arranged the plot", async () => {
    await open("Forecast trajectories");
    expect(screen.getByText("Arrangement").closest("details")!.open).toBe(false);
    press("◂ Views");
    await screen.findByLabelText("Data");
    change("Data", "propose.candidates candidates");
    press("Which candidate has the best fitness?");
    expect((await screen.findByText("Arrangement")).closest("details")!.open).toBe(true);
  });

  it("say why something cannot be turned on, also to those who cannot see it", async () => {
    const props = await open("Forecast intervals");
    const level = within(screen.getByRole("group", { name: "Intervals" })).getAllByRole("checkbox").find((box) => box.getAttribute("aria-disabled") === "true")!;
    level.focus();
    expect(document.activeElement).toBe(level);
    expect(describedBy(level)).toMatch(/members/);
    const before = saved(props);
    fireEvent.click(level);
    expect(saved(props)).toEqual(before);
    expect((level as HTMLInputElement).checked).toBe(false);
  });

  it("color categories, and part them into panels, by the role of their column", async () => {
    const props = await open("Forecast trajectories");
    fireEvent.click(screen.getByText("Arrangement"));
    change("A panel for each", "");
    expect(saved(props).facet.wrap).toBeUndefined();
    change("A panel for each", "@variable");
    expect(off("Reset view")).toBe(true);
    advanced();
    change("A panel for each", "");
    change("A panel for each", "variable_id");
    expect(off("Reset view")).toBe(true);
  });

  it("stay when the plot cannot be drawn, with the way back", async () => {
    const props = await open("Forecast intervals");
    const opened = saved(props);
    toggle("Variables", "x");
    const compile = vi.spyOn(compiling, "compilePlot").mockImplementation(() => { throw new Error("too much of it"); });
    toggle("Variables", "y");
    expect(await screen.findByText(/too much of it/)).toBeTruthy();
    expect(variables()).toBeTruthy();
    compile.mockRestore();
    press("Reset view");
    expect(saved(props)).toEqual(opened);
    await waitFor(() => expect(panels()).toBe(2));
  });

  it("can have the whole window, until they are closed", async () => {
    const props = await open("Forecast intervals");
    press("Enlarge");
    expect(props.api.maximize).toHaveBeenCalledTimes(1);
    press("Smaller");
    expect(props.api.exitMaximized).toHaveBeenCalledTimes(1);
    expect(variables()).toBeTruthy();
    press("Enlarge");
    press("Adjust");
    expect(props.api.exitMaximized).toHaveBeenCalledTimes(2);
  });

  it("open only on demand in a small panel, which they enlarge", async () => {
    Object.assign(panelSize, { width: 560, height: 440 });
    const props = await open("Forecast intervals");
    expect(screen.queryByRole("group", { name: "Variables" })).toBeNull();
    expect(button("Adjust").getAttribute("aria-pressed")).toBe("false");
    press("Adjust");
    expect(props.api.maximize).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("group", { name: "Variables" })).toBeTruthy();
    press("Smaller");
    expect(props.api.isMaximized()).toBe(false);
    expect(screen.queryByRole("group", { name: "Variables" })).toBeNull();
    press("Adjust");
    press("Adjust");
    expect(props.api.isMaximized()).toBe(false);
    expect(screen.queryByRole("group", { name: "Variables" })).toBeNull();
    press("Adjust");
    press("◂ Views");
    expect(props.api.isMaximized()).toBe(false);
  });

  it("open with a view in a narrow panel that is tall", async () => {
    Object.assign(panelSize, { width: 560, height: 800 });
    await open("Forecast intervals");
    expect(variables()).toBeTruthy();
  });

  it("are shown where they are in a window of its own, however small", async () => {
    Object.assign(panelSize, { width: 560, height: 440 });
    const props = panelProps();
    Object.assign(props.api, { location: { type: "floating" } });
    render(<PlotPanel {...props} />);
    await choose("Forecast intervals");
    press("Adjust");
    expect(await screen.findByRole("group", { name: "Variables" })).toBeTruthy();
    expect(props.api.maximize).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Enlarge" })).toBeNull();
  });

  it("leave out the notes in a small window of its own, where the plot needs the room", async () => {
    Object.assign(panelSize, { width: 560, height: 440 });
    render(<PlotPanel {...panelProps({}, dockGroup("floating"))} />);
    await choose("Forecast intervals");
    expect(document.querySelector(".plot-notes")).toBeTruthy();
    press("Adjust");
    await screen.findByRole("group", { name: "Variables" });
    expect(document.querySelector(".plot-notes")).toBeNull();
    press("Adjust");
    expect(document.querySelector(".plot-notes")).toBeTruthy();
  });

  it("give the window back from any panel of the group that has it", async () => {
    Object.assign(panelSize, { width: 560, height: 440 });
    const group = dockGroup();
    const show = async (view: string) => {
      const shown = render(<PlotPanel {...panelProps({}, group)} />);
      const inside = within(shown.container);
      const presses = (name: string) => pressOn(inside.getByRole("button", { name }));
      if (view) {
        await inside.findByText(view);
        presses(`${view}: predict.predictions`);
        await inside.findByTestId("chart");
      } else await inside.findByText("Forecast intervals");
      return { inside, presses };
    };
    const first = await show("Forecast intervals");
    const second = await show("Forecast trajectories");
    const gallery = await show("");
    expect(gallery.inside.queryByRole("button", { name: "Smaller" })).toBeNull();
    // Closing the settings of the one gives back the window that the other took.
    first.presses("Adjust");
    expect(group.api.isMaximized()).toBe(true);
    expect(await second.inside.findByRole("group", { name: "Variables" })).toBeTruthy();
    second.presses("Adjust");
    expect(group.api.isMaximized()).toBe(false);
    expect(first.inside.queryByRole("button", { name: "Smaller" })).toBeNull();
    // Also one that has no settings open, and one that shows no plot.
    for (const other of [second, gallery]) {
      first.presses("Adjust");
      expect(group.api.isMaximized()).toBe(true);
      other.presses("Smaller");
      expect(group.api.isMaximized()).toBe(false);
    }
    first.presses("Adjust");
    second.presses("◂ Views");
    expect(group.api.isMaximized()).toBe(false);
  });

  it("can be made smaller also where no run is chosen", () => {
    useStore.setState({ runId: null });
    const props = panelProps();
    props.api.maximize();
    render(<PlotPanel {...props} />);
    press("Smaller");
    expect(props.api.isMaximized()).toBe(false);
  });

  it("are as they were when a small panel has them again", async () => {
    Object.assign(panelSize, { width: 560, height: 440 });
    await open("Forecast intervals");
    press("Adjust");
    advanced();
    press("Save as a view…");
    change("Name", "Half a na");
    change("Description", "Half a desc");
    press("Smaller");
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(document.activeElement).toBe(button("Adjust"));
    press("Adjust");
    expect(field("Name").value).toBe("Half a na");
    expect(field("Description").value).toBe("Half a desc");
    expect(button("Advanced").getAttribute("aria-pressed")).toBe("true");
  });

  it("are in their place before the plot is drawn, once and at its size", async () => {
    const compile = vi.spyOn(compiling, "compilePlot");
    await open("Forecast intervals");
    expect(new Set(compile.mock.calls.map(([, , , size]) => size.width))).toEqual(new Set([500]));
    compile.mockRestore();
  });
});

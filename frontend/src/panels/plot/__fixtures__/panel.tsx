// What the tests of the Plot panel share: a panel of a run, without dockview, a server or a canvas.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { api, type ViewDoc } from "../../../api/client";
import type { Summary } from "../../../api/types";
import { emptySummary, useStore } from "../../../state/store";
import { RUNS } from "../../../viz/__fixtures__/runs";
import type { PlotDoc } from "../../../viz/doc";
import { useSavedViews } from "../../../viz/savedViews";
import { PlotPanel } from "../../PlotPanel";
import { chart } from "./chart";

export type Props = ComponentProps<typeof PlotPanel>;
export const run = RUNS.synthetic;

/** A group of the dock: the whole window goes to all its panels, and the dock tells every panel. */
export function dockGroup(type: "grid" | "floating" = "grid") {
  const heard = new Set<() => void>();
  let maximized = false;
  const set = (next: boolean) => {
    if (maximized === next) return;
    maximized = next;
    heard.forEach((hear) => hear());
  };
  return {
    api: { location: { type }, isMaximized: () => maximized, maximize: () => set(true), exitMaximized: () => set(false) },
    containerApi: { onDidMaximizedGroupChange: (hear: () => void) => (heard.add(hear), { dispose: () => heard.delete(hear) }) },
  };
}

export function panelProps(params: Record<string, unknown> = {}, { api: group, containerApi } = dockGroup()): Props {
  const panelApi = {
    updateParameters: vi.fn(), setTitle: vi.fn(), isVisible: true, onDidVisibilityChange: () => ({ dispose: () => {} }), onDidLocationChange: () => ({ dispose: () => {} }),
    ...group, maximize: vi.fn(group.maximize), exitMaximized: vi.fn(group.exitMaximized),
  };
  return { api: panelApi, containerApi, params } as unknown as Props;
}

/** The last parameters given to dockview. */
export function params(props: Props): Record<string, unknown> {
  const calls = vi.mocked(props.api.updateParameters).mock.calls;
  return calls[calls.length - 1][0] as Record<string, unknown>;
}

/** The plot of the last parameters given to dockview. */
export const saved = (props: Props): PlotDoc => params(props).plot as PlotDoc;

/** The runs differ by id, as each has a message store of its own. */
let runs = 0;

/** How large the panel is. */
export const panelSize = { width: 800, height: 400 };

/** The views that the server has. */
export const server: { views: ViewDoc[] } = { views: [] };

/** For each test, a finished run, with the cursor at its last tick. */
export function setUp(): void {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly heard: (entries: unknown[]) => void) {}
      observe(element: Element) {
        // The drawing's own place is what the settings beside it leave.
        const beside = element.matches(".plot-box") && element.closest(".plot-main")?.querySelector(".plot-drawer") ? 300 : 0;
        this.heard([{ contentRect: { ...panelSize, width: panelSize.width - beside } }]);
      }
      disconnect() {}
    });
    vi.spyOn(api, "streams").mockImplementation(async (_, after = 0) => (after ? { ...run.streams, streams: [] } : run.streams));
    vi.spyOn(api, "messageData").mockImplementation(async (_, idx) => ({ messages: run.messages.filter((m) => idx.includes(m.idx)), left: [] }));
    server.views = [];
    Object.assign(panelSize, { width: 800, height: 400 });
    vi.spyOn(api, "views").mockImplementation(async () => server.views);
    useSavedViews.setState({ views: null, error: null });
    const ticks = [0, 1, 2, 3, 4].map((tick) => ({ tick, logical_time: null, duration_ns: 1, rel_end_ns: null, invocations: [] }));
    const summary: Summary = { ...emptySummary(), state: "completed", ticks, message_count: run.messages.length };
    useStore.setState({ runId: `run-${++runs}`, summary, live: false, selection: null, cursor: { mode: "paused", pos: 4, speed: 4 } });
    chart.props = null;
  });
  afterEach(() => {
    cleanup();
    useStore.setState({ runId: null, summary: null });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}

/** Presses a button, which gets the focus as in a browser. */
export function pressOn(element: HTMLElement): void {
  element.focus();
  fireEvent.click(element);
}

/** Chooses a view in the gallery that is shown. */
export async function choose(view: string, source = "predict.predictions"): Promise<void> {
  const card = (await screen.findByText(view, { selector: "section b" })).closest("section")!;
  pressOn(within(card).getByRole("button", { name: `${view}: ${source}` }));
  await waitFor(() => expect(chart.props?.compiled.empty).toBe(false));
}

/** Opens a view from the gallery; returns the panel's props. */
export async function open(view: string, source?: string, given: Record<string, unknown> = {}): Promise<Props> {
  const props = panelProps(given);
  render(<PlotPanel {...props} />);
  await choose(view, source);
  // The settings follow a few messages of each stream.
  await act(async () => {});
  return props;
}

export const button = (name: string | RegExp) => screen.getByRole("button", { name });
export const press = (name: string | RegExp) => pressOn(button(name));
export const off = (name: string | RegExp) => button(name).getAttribute("aria-disabled") === "true";
/** What a control is described by, beside its name. */
export const describedBy = (element: Element) => (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
/** Shows the full editor. */
export const advanced = () => press("Advanced");
export const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement | HTMLSelectElement;
export const change = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });

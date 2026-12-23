// Layout documents: dockview's serialized state (which holds each panel's parameters).
import type { DockviewApi, SerializedDockview } from "dockview-react";

const LAST_KEY = "praenora.layout.last";
const FILE_KIND = "praenora-dashboard-layout";

export function saveLast(layout: object): void {
  localStorage.setItem(LAST_KEY, JSON.stringify(layout));
}

export function loadLast(): SerializedDockview | null {
  const text = localStorage.getItem(LAST_KEY);
  if (!text) return null;
  try {
    return JSON.parse(text) as SerializedDockview;
  } catch {
    return null;
  }
}

export function forgetLast(): void {
  localStorage.removeItem(LAST_KEY);
}

export function toFile(name: string, layout: object): string {
  return JSON.stringify({ kind: FILE_KIND, version: 1, name, layout }, null, 2);
}

export function layoutFromFile(text: string): { name: string; layout: SerializedDockview } {
  const doc = JSON.parse(text);
  const layout = doc?.kind === FILE_KIND ? doc.layout : doc;
  if (!layout || typeof layout !== "object" || !("grid" in layout) || !("panels" in layout)) {
    throw new Error("not a dashboard layout file");
  }
  return { name: typeof doc.name === "string" ? doc.name : "imported", layout };
}

/** The default arrangement: management on the left, the graph and plots in the middle, data on the
 * right, telemetry along the bottom. */
export function buildDefault(api: DockviewApi): void {
  api.clear();
  api.addPanel({ id: "runs", component: "runs", title: "Runs" });
  api.addPanel({ id: "launch", component: "launch", title: "Launch", position: { referencePanel: "runs", direction: "within" } });
  api.addPanel({ id: "runtimes", component: "runtimes", title: "Runtimes", position: { referencePanel: "runs", direction: "within" } });
  api.addPanel({ id: "graph", component: "graph", title: "Workflow", position: { referencePanel: "runs", direction: "right" } });
  api.addPanel({ id: "plot", component: "plot", title: "Plot", position: { referencePanel: "graph", direction: "within" } });
  api.addPanel({ id: "inspector", component: "inspector", title: "Data", position: { referencePanel: "graph", direction: "right" } });
  api.addPanel({ id: "steps", component: "steps", title: "Steps", position: { referencePanel: "inspector", direction: "within" } });
  api.addPanel({ id: "ticks", component: "ticks", title: "Tick timing", position: { referencePanel: "graph", direction: "below" } });
  api.addPanel({ id: "step-timing", component: "stepTiming", title: "Step timing", position: { referencePanel: "ticks", direction: "within" } });
  api.addPanel({ id: "timeline", component: "timeline", title: "Timeline", position: { referencePanel: "ticks", direction: "within" } });
  api.addPanel({ id: "logs", component: "logs", title: "Logs", position: { referencePanel: "inspector", direction: "below" } });
  api.getPanel("runs")?.api.setActive();
  api.getPanel("graph")?.api.setActive();
  api.getPanel("ticks")?.api.setActive();
}

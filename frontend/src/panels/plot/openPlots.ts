import type { DockviewApi } from "dockview-react";
import { readLeft } from "./history";

/**
 * Opens a Plot panel on the views of a source: in the place of one that shows no plot yet and keeps
 * no changed ones, or else with the other plots or, failing that, the workflow.
 */
export function openPlots(dock: DockviewApi, source: string): void {
  const plots = dock.panels.filter((p) => p.view.contentComponent === "plot");
  const gallery = plots.find((p) => !p.params?.plot && readLeft(p.params?.left).length === 0);
  const beside = gallery ?? plots[0] ?? dock.panels.find((p) => p.view.contentComponent === "graph");
  dock.addPanel({
    id: `plot-${Date.now().toString(36)}`,
    component: "plot",
    title: "Plot",
    params: { focus: source },
    ...(beside ? { position: { referencePanel: beside.id, direction: "within" as const } } : {}),
  });
  if (gallery) dock.removePanel(gallery);
}

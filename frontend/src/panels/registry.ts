import type { IDockviewPanelProps } from "dockview-react";
import type { FunctionComponent } from "react";
import { withBoundary } from "../components/PanelBoundary";
import { GraphPanel } from "./GraphPanel";
import { InspectorPanel } from "./InspectorPanel";
import { LaunchPanel } from "./LaunchPanel";
import { LogsPanel } from "./LogsPanel";
import { PlotPanel } from "./PlotPanel";
import { RunsPanel } from "./RunsPanel";
import { RuntimesPanel } from "./RuntimesPanel";
import { StepsPanel } from "./StepsPanel";
import { StepTimingPanel } from "./StepTimingPanel";
import { TickTimingPanel } from "./TickTimingPanel";
import { TimelinePanel } from "./TimelinePanel";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Panel = FunctionComponent<IDockviewPanelProps<any>>;

/** Every panel type: its dockview component name, title, and component. */
export const PANELS: Record<string, { title: string; component: Panel }> = {
  runs: { title: "Runs", component: RunsPanel },
  launch: { title: "Launch", component: LaunchPanel },
  runtimes: { title: "Runtimes", component: RuntimesPanel },
  graph: { title: "Workflow", component: GraphPanel },
  plot: { title: "Plot", component: PlotPanel },
  steps: { title: "Steps", component: StepsPanel },
  inspector: { title: "Data", component: InspectorPanel },
  ticks: { title: "Tick timing", component: TickTimingPanel },
  stepTiming: { title: "Step timing", component: StepTimingPanel },
  timeline: { title: "Timeline", component: TimelinePanel },
  logs: { title: "Logs", component: LogsPanel },
};

export const COMPONENTS = Object.fromEntries(Object.entries(PANELS).map(([k, v]) => [k, withBoundary(v.component)]));

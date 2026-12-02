import type { EChartsOption } from "echarts";
import type { IDockviewPanelProps } from "dockview-react";
import { useMemo } from "react";
import type { Summary } from "../api/types";
import { Chart } from "../components/Chart";
import { axisStyle, baseOption, fmtNs, ms, SERIES, stepColor } from "../components/theme";
import { useStore } from "../state/store";
import { usePanelParams } from "./params";

type Mode = "lines" | "distribution" | "parts";

interface Params {
  mode: Mode;
}

const PARTS = ["prepare_ns", "library_wait_ns", "transport_ns", "module_ns", "services_ns", "check_ns", "validation_ns"];

function quantiles(values: number[]): [number, number, number, number, number] {
  const v = [...values].sort((a, b) => a - b);
  const q = (p: number) => {
    const i = (v.length - 1) * p;
    const lo = Math.floor(i);
    return v[lo] + (v[Math.ceil(i)] - v[lo]) * (i - lo);
  };
  return [v[0], q(0.25), q(0.5), q(0.75), v[v.length - 1]];
}

function build(summary: Summary, mode: Mode): EChartsOption | string {
  const base = baseOption();
  const tooltip = {
    ...base.tooltip,
    valueFormatter: (v: unknown) => (typeof v === "number" ? fmtNs(Math.round(v * 1e6)) : "–"),
  };
  if (mode === "lines") {
    return {
      ...base,
      tooltip: { ...tooltip, trigger: "axis" },
      legend: { ...base.legend, show: summary.schedule.length > 1 },
      xAxis: { type: "value", name: "tick", minInterval: 1, ...axisStyle },
      yAxis: { type: "value", name: "ms", ...axisStyle },
      dataZoom: summary.ticks.length > 60 ? [{ type: "inside" }] : [],
      series: summary.schedule.map((step) => ({
        name: step,
        type: "line",
        showSymbol: summary.ticks.length < 60,
        symbolSize: 8,
        lineStyle: { width: 2 },
        color: stepColor(step, summary.schedule),
        data: summary.ticks.flatMap((t) =>
          t.invocations.filter((i) => i.step === step).map((i) => [t.tick, ms(i.duration_ns)]),
        ),
      })),
    };
  }
  if (mode === "distribution") {
    const steps = summary.schedule.filter((s) => (summary.steps[s]?.count ?? 0) > 0);
    const data = steps.map((step) =>
      quantiles(summary.ticks.flatMap((t) => t.invocations.filter((i) => i.step === step).map((i) => ms(i.duration_ns)))),
    );
    return {
      ...base,
      tooltip: { ...tooltip, trigger: "item" },
      legend: { show: false },
      xAxis: { type: "category", data: steps, ...axisStyle },
      yAxis: { type: "value", name: "ms", ...axisStyle },
      series: [
        {
          type: "boxplot",
          data: data.map((d, i) => ({ value: d, itemStyle: { color: "transparent", borderColor: stepColor(steps[i], summary.schedule), borderWidth: 2 } })),
        },
      ],
    };
  }
  const steps = summary.status?.steps.filter((s) => s.timings?.invocations) ?? [];
  if (steps.length === 0) {
    return "Time by part needs a runtime whose status snapshots carry timings (the next release; a local build of develop).";
  }
  return {
    ...base,
    tooltip: { ...tooltip, trigger: "axis", axisPointer: { type: "shadow" } },
    legend: { ...base.legend, show: true },
    grid: { ...base.grid, left: 90 },
    xAxis: { type: "value", name: "ms (whole run)", ...axisStyle },
    yAxis: { type: "category", data: steps.map((s) => s.step), ...axisStyle },
    series: PARTS.map((part, i) => ({
      name: part.replace(/_ns$/, ""),
      type: "bar",
      stack: "parts",
      color: SERIES[i],
      itemStyle: { borderColor: "#191919", borderWidth: 1 },
      data: steps.map((s) => ms(s.timings?.invocations?.[part] ?? 0)),
    })),
  };
}

export function StepTimingPanel(props: IDockviewPanelProps<Params>) {
  const [params, update] = usePanelParams(props, { mode: "lines" as Mode });
  const summary = useStore((s) => s.summary);
  const option = useMemo(() => (summary && summary.ticks.length ? build(summary, params.mode) : null), [summary, params.mode]);
  return (
    <div className="panel chart-panel">
      <div className="panel-toolbar">
        <span className="muted">Step invocation durations</span>
        <select value={params.mode} onChange={(e) => update({ mode: e.target.value as Mode })}>
          <option value="lines">per tick</option>
          <option value="distribution">distribution</option>
          <option value="parts">time by part</option>
        </select>
      </div>
      {option === null ? (
        <div className="muted">No invocations yet.</div>
      ) : typeof option === "string" ? (
        <div className="muted pad">{option}</div>
      ) : (
        <Chart option={option} />
      )}
    </div>
  );
}

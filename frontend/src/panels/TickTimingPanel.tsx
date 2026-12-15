import type { EChartsOption } from "echarts";
import type { IDockviewPanelProps } from "dockview-react";
import { useMemo } from "react";
import { Chart } from "../components/Chart";
import { axisStyle, baseOption, fmtNs, ms, OTHER, stepColor } from "../components/theme";
import { posOfTick } from "../state/cursor";
import { useFocus, useStore } from "../state/store";
import { usePanelParams } from "./params";

interface Params {
  stacked: boolean;
}

export function TickTimingPanel(props: IDockviewPanelProps<Params>) {
  const [params, update] = usePanelParams(props, { stacked: true });
  const summary = useStore((s) => s.summary);
  const setPos = useStore((s) => s.setPos);
  const focus = useFocus();

  const option = useMemo<EChartsOption | null>(() => {
    if (!summary || summary.ticks.length === 0) return null;
    const ticks = summary.ticks;
    const categories = ticks.map((t) => String(t.tick));
    const marker = {
      silent: true,
      symbol: "none",
      lineStyle: { color: "#efefef", type: "solid" as const, width: 1 },
      label: { show: false },
      data: focus.tick !== null ? [{ xAxis: String(focus.tick) }] : [],
    };
    const base = baseOption();
    // A 1px surface gap separates stacked segments, unless the bars are too thin to carry one.
    const gap = ticks.length <= 80 ? { borderColor: "#191919", borderWidth: 1 } : {};
    const series = params.stacked
      ? [
          ...summary.schedule.map((step, i) => ({
            name: step,
            type: "bar" as const,
            stack: "tick",
            color: stepColor(step, summary.schedule),
            itemStyle: gap,
            data: ticks.map((t) => {
              const inv = t.invocations.find((x) => x.step === step);
              return inv ? ms(inv.duration_ns) : 0;
            }),
            markLine: i === 0 ? marker : undefined,
          })),
          {
            name: "tick overhead",
            type: "bar" as const,
            stack: "tick",
            color: OTHER,
            itemStyle: gap,
            data: ticks.map((t) => {
              const steps = t.invocations.reduce((a, x) => a + x.duration_ns, 0);
              return t.duration_ns === null ? 0 : ms(Math.max(0, t.duration_ns - steps));
            }),
          },
        ]
      : [
          {
            name: "tick duration",
            type: "bar" as const,
            color: "#338ced",
            data: ticks.map((t) => (t.duration_ns === null ? null : ms(t.duration_ns))),
            markLine: marker,
          },
        ];
    return {
      ...base,
      tooltip: {
        ...base.tooltip,
        trigger: "axis",
        axisPointer: { type: "shadow" },
        valueFormatter: (v) => (typeof v === "number" ? fmtNs(Math.round(v * 1e6)) : "–"),
      },
      legend: { ...base.legend, show: series.length > 1 },
      xAxis: { type: "category", data: categories, name: "tick", nameLocation: "middle", nameGap: 26, ...axisStyle },
      yAxis: { type: "value", name: "ms", ...axisStyle },
      dataZoom: ticks.length > 60 ? [{ type: "inside" }, { type: "slider", height: 14, bottom: 4 }] : [],
      series,
    };
  }, [summary, focus.tick, params.stacked]);

  if (!option) return <div className="panel muted">No ticks yet.</div>;
  return (
    <div className="panel chart-panel">
      <div className="panel-toolbar">
        <span className="muted">Duration of each tick; click a bar to move the cursor there</span>
        <label className="check">
          <input type="checkbox" checked={params.stacked} onChange={(e) => update({ stacked: e.target.checked })} /> by step
        </label>
      </div>
      <Chart
        option={option}
        onClick={(p) => summary && p.name !== undefined && setPos(posOfTick(summary, Number(p.name)))}
      />
    </div>
  );
}

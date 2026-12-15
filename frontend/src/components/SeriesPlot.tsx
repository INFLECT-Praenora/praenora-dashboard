import type { EChartsOption } from "echarts";
import { useMemo } from "react";
import type { Row } from "../inspect/renderers";
import { toSeries } from "../inspect/renderers";
import { Chart } from "./Chart";
import { axisStyle, baseOption, OTHER, SERIES } from "./theme";

export function SeriesPlot({ rows, unit }: { rows: Row[]; unit?: string }) {
  const option = useMemo<EChartsOption>(() => {
    const series = toSeries(rows);
    const shown = series.slice(0, SERIES.length - 1);
    const folded = series.slice(SERIES.length - 1);
    const all = folded.length
      ? [...shown, { name: `Other (${folded.length})`, points: folded.flatMap((s) => s.points) }]
      : shown;
    return {
      ...baseOption(),
      tooltip: { ...baseOption().tooltip, trigger: "axis" },
      xAxis: { type: "value", name: unit ? `time (${unit})` : "time", ...axisStyle },
      yAxis: { type: "value", scale: true, ...axisStyle },
      legend: { ...baseOption().legend, show: all.length > 1 },
      series: all.map((s, i) => ({
        name: s.name,
        type: "line",
        data: s.points,
        showSymbol: s.points.length < 60,
        symbolSize: 8,
        lineStyle: { width: 2 },
        color: i < shown.length ? SERIES[i] : OTHER,
        endLabel: all.length <= 4 ? { show: true, formatter: "{a}", color: "#9c9c9c" } : undefined,
      })),
    };
  }, [rows, unit]);
  return (
    <div className="series-plot">
      <Chart option={option} />
    </div>
  );
}

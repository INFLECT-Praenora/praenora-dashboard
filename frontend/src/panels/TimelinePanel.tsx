import type { CustomSeriesRenderItemAPI, CustomSeriesRenderItemParams, EChartsOption } from "echarts";
import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import type { TimingProfile } from "../api/types";
import { Chart } from "../components/Chart";
import { axisStyle, baseOption } from "../components/theme";
import { fromLogs, fromProfile } from "./timelineBars";
import { useFocus, useStore } from "../state/store";
import { usePanelParams } from "./params";

interface Params {
  window: number;
  source: "logs" | "profile";
}

export function TimelinePanel(props: IDockviewPanelProps<Params>) {
  const [params, update] = usePanelParams(props, { window: 3, source: "logs" as const });
  const summary = useStore((s) => s.summary);
  const runId = useStore((s) => s.runId);
  const setError = useStore((s) => s.setError);
  const focus = useFocus();
  const [profile, setProfile] = useState<{ runId: string; data: TimingProfile } | null>(null);
  const useProfile = params.source === "profile" && !!summary?.has_timings;

  useEffect(() => {
    if (!useProfile || !runId || profile?.runId === runId) return;
    api.timings(runId).then((data) => setProfile({ runId, data }), setError);
  }, [useProfile, runId, profile?.runId, setError]);

  const option = useMemo<EChartsOption | null>(() => {
    if (!summary || focus.tick === null) return null;
    const last = focus.executing ? Math.max(0, focus.tick - 1) : focus.tick;
    const first = Math.max(0, last - params.window + 1);
    const data =
      useProfile && profile?.runId === runId ? fromProfile(profile.data, summary.schedule, first, last) : fromLogs(summary, first, last);
    if (data.bars.length === 0) return null;
    const origin = data.origin;
    const base = baseOption();
    return {
      ...base,
      grid: { ...base.grid, left: 120, top: 16 },
      legend: { show: false },
      tooltip: {
        ...base.tooltip,
        formatter: (p: unknown) => {
          const v = (p as { value: [number, number, number, number, string, string] }).value;
          return `${v[4]}<br/>${v[5]}`;
        },
      },
      xAxis: { type: "value", name: "µs", min: 0, ...axisStyle },
      yAxis: { type: "category", data: data.lanes, inverse: true, ...axisStyle },
      dataZoom: [{ type: "inside", filterMode: "weakFilter" }],
      series: [
        {
          type: "custom",
          encode: { x: [1, 2], y: 0 },
          data: data.bars.map((b) => ({
            value: [b.lane, b.start - origin, b.end - origin, b.depth, b.name, b.detail],
            itemStyle: { color: b.color },
          })),
          renderItem: (_params: CustomSeriesRenderItemParams, a: CustomSeriesRenderItemAPI) => {
            const lane = a.value(0) as number;
            const depth = a.value(3) as number;
            const start = a.coord([a.value(1), lane]);
            const end = a.coord([a.value(2), lane]);
            const band = (a.size?.([0, 1]) as number[])[1] * 0.8;
            const h = Math.max(3, band / (1 + depth * 0.45));
            return {
              type: "rect",
              shape: { x: start[0], y: start[1] - band / 2 + (band - h), width: Math.max(1, end[0] - start[0]), height: h - 1, r: 2 },
              style: a.style(),
            };
          },
        },
      ],
    };
  }, [summary, focus.tick, focus.executing, params.window, useProfile, profile, runId]);

  return (
    <div className="panel chart-panel">
      <div className="panel-toolbar">
        <span className="muted">Where the time went</span>
        <label className="field-inline">
          ticks
          <input type="number" min={1} max={50} value={params.window} onChange={(e) => update({ window: Math.max(1, Number(e.target.value)) })} />
        </label>
        <select value={params.source} onChange={(e) => update({ source: e.target.value as Params["source"] })}>
          <option value="logs">from logs</option>
          <option value="profile" disabled={!summary?.has_timings}>timing profile</option>
        </select>
        {summary?.has_timings && runId && (
          <button title="open in ui.perfetto.dev" onClick={() => api.timingsFile(runId).then((f) => save(f, `${runId}-timings.json`), setError)}>
            profile ⤓
          </button>
        )}
      </div>
      {option ? <Chart option={option} /> : <div className="muted pad">No completed tick at the cursor.</div>}
    </div>
  );
}

/** Save a file the API sent (fetched with the token) as a download. */
function save(file: Blob, name: string) {
  const href = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000); // some browsers read it after click returns
}

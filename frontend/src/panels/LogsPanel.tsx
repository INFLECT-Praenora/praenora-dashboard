import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import type { LogRecord } from "../api/types";
import { STATUS } from "../components/theme";
import { useFocus, useStore } from "../state/store";
import { usePanelParams } from "./params";

interface Params {
  level: string;
  followCursor: boolean;
  search: string;
}

const LEVEL_COLOR: Record<string, string> = { warn: STATUS.warning, error: STATUS.critical, critical: STATUS.critical };

export function LogsPanel(props: IDockviewPanelProps<Params>) {
  const [params, update] = usePanelParams(props, { level: "info", followCursor: false, search: "" });
  const runId = useStore((s) => s.runId);
  const logCount = useStore((s) => s.summary?.log_count ?? 0);
  const setError = useStore((s) => s.setError);
  const focus = useFocus();
  const [data, setData] = useState<{ total: number; records: LogRecord[] }>({ total: 0, records: [] });
  const tick = params.followCursor ? focus.dataTick : null;
  const bucket = Math.floor(logCount / 50);

  useEffect(() => {
    if (!runId) return;
    let current = true;
    const timer = setTimeout(() => {
      api.logs(runId, { level: params.level, tick: tick ?? undefined, limit: 2000, tail: true }).then((d) => current && setData(d), setError);
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [runId, params.level, tick, bucket, setError]);

  const records = useMemo(() => {
    const q = params.search.toLowerCase();
    return q ? data.records.filter((r) => `${r.logger} ${r.body} ${JSON.stringify(r.attributes)}`.toLowerCase().includes(q)) : data.records;
  }, [data, params.search]);

  if (!runId) return <div className="panel muted">Select a run.</div>;
  return (
    <div className="panel logs-panel">
      <div className="panel-toolbar">
        <select value={params.level} onChange={(e) => update({ level: e.target.value })}>
          {["trace", "debug", "info", "warn", "error"].map((l) => <option key={l} value={l}>{l}+</option>)}
        </select>
        <label className="check">
          <input type="checkbox" checked={params.followCursor} onChange={(e) => update({ followCursor: e.target.checked })} /> tick at cursor
        </label>
        <input placeholder="filter" value={params.search} onChange={(e) => update({ search: e.target.value })} />
        <span className="muted small">{records.length} of {data.total}</span>
      </div>
      <div className="scroll">
        <table className="data logs">
          <tbody>
            {records.map((r) => (
              <tr key={r.idx}>
                <td className="small mono">{r.timestamp.slice(11, 23)}</td>
                <td style={{ color: LEVEL_COLOR[r.level] }}>{r.level}</td>
                <td className="small">{r.logger}</td>
                <td className="num small">{r.attributes.tick !== undefined ? `t${String(r.attributes.tick)}` : ""}</td>
                <td title={JSON.stringify(r.attributes, null, 1)}>{r.body}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import type { TraceEntry, TraceRecord } from "../api/types";
import { DataTable } from "../components/DataTable";
import { JsonTree } from "../components/JsonTree";
import { SeriesPlot } from "../components/SeriesPlot";
import { useThrottled } from "../hooks/useThrottled";
import { detectRenderers, findRecordArrays, seriesArrays, type RendererKind } from "../inspect/renderers";
import { useFocus, useStore } from "../state/store";
import { edgeEntries } from "./edgeEntries";
import { MessageCache } from "./messageCache";
import { usePanelParams } from "./params";
import { openPlots } from "./plot/openPlots";

interface Params {
  renderers: Record<string, RendererKind>;
  showLookups: boolean;
}

// Records fetched for the selected run (a run's messages can be large): dropped when another run
// is selected, whether or not the inspector is open.
const records = new MessageCache(256);
records.select(useStore.getState().runId);
useStore.subscribe((state) => records.select(state.runId));

function Message({ runId, entry, kind, onKind, onPlot }: {
  runId: string;
  entry: TraceEntry;
  kind: RendererKind | undefined;
  onKind: (kind: RendererKind) => void;
  /** Opens the plots of a source. */
  onPlot: (source: string) => void;
}) {
  const key = `${runId}:${entry.idx}`;
  // Keep showing the previous message of this port until the new one arrives.
  const [loaded, setLoaded] = useState<{ key: string; record: TraceRecord } | null>(() => {
    const cached = records.get(runId, entry.idx);
    return cached ? { key, record: cached } : null;
  });
  const setError = useStore((s) => s.setError);
  useEffect(() => {
    const cached = records.get(runId, entry.idx);
    if (cached) return setLoaded({ key, record: cached });
    let current = true;
    api.message(runId, entry.idx).then((r) => {
      records.set(runId, entry.idx, r);
      if (current) setLoaded({ key, record: r });
    }, setError);
    return () => {
      current = false;
    };
  }, [key, runId, entry.idx, setError]);
  const record = loaded?.record;
  const stale = loaded !== null && loaded.key !== key;
  const data = record?.envelope?.data;
  const kinds = useMemo(() => detectRenderers(data), [data]);
  const shown = kind && kinds.includes(kind) ? kind : kinds[kinds.length - 1] === "series" ? "table" : "json";
  const unit = (data as { time_unit?: string } | undefined)?.time_unit;
  return (
    <div className={stale ? "message stale" : "message"}>
      <div className="message-head">
        <span className={`badge ${entry.direction}`}>{entry.direction ?? entry.phase}</span>
        <b>{entry.step}.{entry.port ?? "—"}</b>
        <span className="muted"> {entry.type ?? ""} · tick {entry.tick ?? "–"}{entry.source && ` · from ${entry.source}`}</span>
        <span className="spacer" />
        {kinds.map((k) => (
          <button key={k} className={k === shown ? "on" : undefined} onClick={() => onKind(k)}>{k}</button>
        ))}
        {entry.source && entry.direction && (
          <button title="Plot the messages of this source" onClick={() => onPlot(entry.source!)}>Plot</button>
        )}
      </div>
      {!record ? (
        <div className="muted">loading…</div>
      ) : shown === "table" ? (
        findRecordArrays(data).map((a) => (
          <div key={a.path}><div className="muted small">{a.path || "(data)"}</div><DataTable rows={a.rows} /></div>
        ))
      ) : shown === "series" ? (
        seriesArrays(data).map((a) => (
          <div key={a.path}><div className="muted small">{a.path || "(data)"}</div><SeriesPlot rows={a.rows} unit={unit} /></div>
        ))
      ) : (
        <JsonTree value={record.envelope ?? record} />
      )}
      {record?.diagnostics !== undefined && (
        <details><summary>diagnostics</summary><JsonTree value={record.diagnostics} /></details>
      )}
    </div>
  );
}

export function InspectorPanel(props: IDockviewPanelProps<Params>) {
  const [params, update] = usePanelParams(props, { renderers: {}, showLookups: false });
  const runId = useStore((s) => s.runId);
  const graph = useStore((s) => s.graph);
  const selection = useStore((s) => s.selection);
  const messageCount = useStore((s) => s.summary?.message_count ?? 0);
  const setError = useStore((s) => s.setError);
  const live = useStore((s) => s.live && s.cursor.mode === "live");
  const focus = useFocus();
  const [entries, setEntries] = useState<TraceEntry[]>([]);
  // A live run can move thousands of ticks a second; refresh the data view at most twice a second.
  const tick = useThrottled(focus.dataTick, live ? 500 : 0);
  const count = useThrottled(messageCount, live ? 500 : 0);

  useEffect(() => {
    if (!runId || tick === null) return setEntries([]);
    let current = true;
    api.messages(runId, { tick }).then((list) => current && setEntries(list), setError);
    return () => {
      current = false;
    };
  }, [runId, tick, count, setError]);

  const edge = selection?.kind === "edge" ? graph?.edges.find((e) => e.id === selection.id) : undefined;
  const step = selection?.kind === "step" ? selection.id : !selection ? focus.step : null;
  const visible = entries.filter((e) => params.showLookups || e.direction !== null);
  const output = selection?.kind === "node" && selection.id.startsWith("outputs.") && graph;
  const along = edge ?? (output ? graph.edges.find((g) => g.target === selection.id) : undefined);
  const shown = along ? edgeEntries(visible, along) : output ? [] : visible.filter((e) => !step || e.step === step);

  if (!runId) return <div className="panel muted">Select a run.</div>;
  const what = edge
    ? `${edge.source}.${edge.source_port} → ${edge.target}.${edge.target_port}${edge.delay ? ` (delay ${edge.delay})` : ""}`
    : selection
      ? selection.id
      : step
        ? `${step} (at cursor)`
        : "all steps";
  return (
    <div className="panel scroll">
      <div className="panel-toolbar">
        <span>Data at tick {tick ?? "–"}: <b>{what}</b></span>
        <label className="check">
          <input type="checkbox" checked={params.showLookups} onChange={(e) => update({ showLookups: e.target.checked })} /> service lookups
        </label>
      </div>
      {shown.length === 0 && (
        <div className="muted pad">
          {messageCount === 0 ? "This run has no message trace (launch with “Trace messages”)." : "No messages for this selection at this tick."}
        </div>
      )}
      {shown.map((e, i) => (
        <Message
          key={`${e.direction}:${e.step}:${e.port}:${shown.slice(0, i).filter((o) => o.step === e.step && o.port === e.port && o.direction === e.direction).length}`}
          runId={runId}
          entry={e}
          kind={e.type ? params.renderers[e.type] : undefined}
          onPlot={(source) => openPlots(props.containerApi, source)}
          onKind={(k) => e.type && update({ renderers: { ...params.renderers, [e.type]: k } })}
        />
      ))}
    </div>
  );
}

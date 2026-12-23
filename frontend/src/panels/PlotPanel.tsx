import type { DockviewPanelApi, IDockviewPanelProps } from "dockview-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { DataTable } from "../components/DataTable";
import { save } from "../components/download";
import { useThrottled } from "../hooks/useThrottled";
import { useHeld, useVisible } from "../hooks/useVisible";
import { posOfTick } from "../state/cursor";
import { useFocus, useStore } from "../state/store";
import { compilePlot, layerLabel, tableLabel, ticksText, type Compiled, type Size } from "../viz/compile";
import { readPlot, type PlotDoc } from "../viz/doc";
import type { Picked } from "../viz/drawing";
import { fileName, toCsv, toPng, toSvg, toVegaLite } from "../viz/export";
import { layerTables, needsOf, type LayerTable } from "../viz/layers";
import { filtered } from "../viz/rows";
import { LIVE_MS, useHighlight, useRunMessages, useSamples, type RunMessages } from "../viz/runMessages";
import type { StreamIndex, Table } from "../viz/table";
import { DARK, LIGHT } from "../viz/theme";
import { VegaChart } from "../viz/VegaChart";
import { usePanelParams } from "./params";
import { Editor } from "./plot/Editor";
import { Gallery } from "./plot/Gallery";

/** What a layout keeps of the panel. It may hold anything: read it with `readParams`. */
interface Params {
  /** A plot document (viz/doc.ts). */
  plot?: unknown;
  /** The gallery shows the views of this source only. */
  focus?: unknown;
  editing?: unknown;
  table?: unknown;
}

const readParams = ({ focus, editing, table }: Params) => ({
  focus: typeof focus === "string" ? focus : undefined,
  editing: editing === true,
  table: table === true,
});

/** The size of an element, a little after it stops changing. */
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width < 1 || height < 1) return; // behind another tab
      const next = { width: Math.floor(width), height: Math.floor(height) };
      const set = () => setSize((now) => (now?.width === next.width && now.height === next.height ? now : next));
      clearTimeout(timer);
      if (first) set();
      else timer = setTimeout(set, 120);
      first = false;
    });
    observer.observe(ref.current);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, []);
  return [ref, size] as const;
}

/** Loads the messages that a plot is made of. */
function useWanted({ messages }: RunMessages, plot: PlotDoc, streams: StreamIndex[], tick: number | null, owner: string): void {
  useEffect(() => {
    const wanted = plot.layers.flatMap((layer) => {
      const { stream, at, against } = needsOf(layer, streams, tick);
      return [...at.map((i) => stream!.idx[i]), ...(against?.idx ?? [])];
    });
    messages.want(owner, [...new Set(wanted)]);
  }, [messages, streams, plot, tick, owner]);
  useEffect(() => () => messages.release(owner), [messages, owner]);
}

interface Made {
  tables: LayerTable[];
  compiled?: Compiled;
  /** Why it has no `compiled`. */
  failure?: string;
  /** How long it took, in milliseconds. */
  took: number;
}

/** The rows behind a plot's layers, without those that their filters leave out. */
const rowsBehind = (plot: PlotDoc, tables: LayerTable[]): Table[] => tables.map(({ table }, i) => filtered(plot.layers[i], table));

/** The tables that the layers draw, each once, by names that tell them apart. */
function tablesToSave(plot: PlotDoc, tables: LayerTable[]): Map<string, Table> {
  const seen = new Set<string>();
  const ids = new Map<Table, number>();
  const named = new Map<string, Table>();
  rowsBehind(plot, tables).forEach((rows, i) => {
    const [layer, { table }] = [plot.layers[i], tables[i]];
    if (!ids.has(table)) ids.set(table, ids.size);
    const id = JSON.stringify([ids.get(table), layer.filters]);
    if (rows.rows.length === 0 || seen.has(id)) return;
    seen.add(id);
    let label = tableLabel(layer);
    if (named.has(label)) label = `${label} (${layerLabel(layer)})`;
    for (let n = 2; named.has(label); n++) label = `${tableLabel(layer)} (${n})`;
    named.set(label, rows);
  });
  return named;
}

function ExportMenu({ plot, tables, run, size }: { plot: PlotDoc; tables: LayerTable[]; run: RunMessages; size: Size }) {
  const [open, setOpen] = useState(false);
  const [caption, setCaption] = useState(true);
  const button = useRef<HTMLButtonElement>(null);
  const setError = useStore((s) => s.setError);
  const onWhite = (picture = true) => compilePlot(plot, tables, LIGHT, size, { colors: run.colors, caption: picture && caption });
  const write = async (extension: string, make: () => Promise<Blob> | Blob, part = "") => {
    setOpen(false);
    try {
      save(await make(), fileName(plot.title + part, extension));
    } catch (e) {
      setError(e);
    }
  };
  const text = (content: string, type: string) => new Blob([content], { type });
  const files = open ? tablesToSave(plot, tables) : new Map<string, Table>();
  return (
    <div
      className="menu"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button ref={button} aria-expanded={open} onClick={() => setOpen(!open)}>Export ▾</button>
      {open && (
        <div className="menu-pop plot-export" onMouseLeave={() => setOpen(false)}>
          <button onClick={() => write("svg", async () => text(await toSvg(onWhite()), "image/svg+xml"))}>SVG picture</button>
          <button onClick={() => write("png", () => toPng(onWhite()))}>PNG picture</button>
          <label className="check"><input type="checkbox" checked={caption} onChange={(e) => setCaption(e.target.checked)} /> notes in the picture</label>
          <button onClick={() => write("vl.json", () => text(toVegaLite(onWhite(false)), "application/json"))}>Vega-Lite, with its data</button>
          {[...files].map(([label, table]) => (
            <button key={label} onClick={() => write("csv", () => text(toCsv(table), "text/csv"), files.size > 1 ? ` ${label}` : "")}>CSV · {label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function PlotTable({ plot, tables }: { plot: PlotDoc; tables: LayerTable[] }) {
  const [chosen, setChosen] = useState(0);
  const rows = useMemo(() => rowsBehind(plot, tables), [plot, tables]);
  const at = Math.min(chosen, tables.length - 1);
  if (at < 0) return <div className="muted pad">This plot has no layers.</div>;
  return (
    <div className="plot-table scroll">
      <div className="form-row">
        {plot.layers.map((layer, i) => (
          <button key={layer.id} className={i === at ? "on" : undefined} aria-pressed={i === at} onClick={() => setChosen(i)}>{layerLabel(layer)}</button>
        ))}
        <span className="muted" title="Filtered, but before the layer's statistic, bins and limits">{rows[at].rows.length} rows behind the drawing</span>
      </div>
      <DataTable rows={rows[at].rows} />
    </div>
  );
}

const MOST_NAMED = 300;

/** The candidates, draws or series of a plot by name: to find one, or to highlight one without a pointer. */
function Highlighter({ compiled }: { compiled: Compiled }) {
  const { highlight, setHighlight } = useHighlight();
  const { kind, names } = useMemo(() => {
    const kinds = new Map<string, Set<string>>();
    for (const { k, e } of compiled.rows) if (k && e) kinds.set(k, (kinds.get(k) ?? new Set()).add(e));
    const [found] = [...kinds].filter(([, all]) => all.size > 1 && all.size <= MOST_NAMED);
    const order = new Intl.Collator(undefined, { numeric: true });
    return { kind: found?.[0], names: found ? [...found[1]].sort(order.compare) : [] };
  }, [compiled]);
  if (!kind) return null;
  const chosen = highlight?.kind === kind ? highlight.id : "";
  return (
    <select aria-label={`Highlight a ${kind}`} value={chosen} onChange={(e) => setHighlight(e.target.value ? { kind, id: e.target.value } : null)}>
      <option value="">highlight a {kind}…</option>
      {chosen && !names.includes(chosen) && <option value={chosen}>{chosen} (not here)</option>}
      {names.map((name) => <option key={name} value={name}>{name}</option>)}
    </select>
  );
}

function Plot({ plot, runId, api, params, update }: {
  plot: PlotDoc;
  runId: string;
  api: DockviewPanelApi;
  params: ReturnType<typeof readParams>;
  update: (patch: Partial<Params>) => void;
}) {
  const owner = useId();
  const run = useRunMessages(runId);
  const { messages, colors } = run;
  const visible = useVisible(api);
  const [box, size] = useSize();
  const [cost, setCost] = useState(0);
  const following = useStore((s) => s.live && s.cursor.mode === "live");
  const { dataTick } = useFocus();
  // Making a plot takes at most half of the time, however fast the run or the replay goes; none
  // while it cannot be seen.
  const interval = Math.max(following ? LIVE_MS : 0, cost > 30 ? 2 * cost : 0);
  const tick = useHeld(useThrottled(dataTick, interval), visible);
  const contents = useHeld(useThrottled(messages.contents(), interval), visible);
  const streams = useMemo(
    () => messages.streams,
    // `contents` stands for the messages and streams that there are.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, contents],
  );
  const { loading, error, listed } = messages;
  const { highlight, setHighlight } = useHighlight();
  const samples = useSamples(run, `${owner} samples`, params.editing && visible);
  useWanted(run, plot, streams, tick, owner);

  const made = useMemo((): Made | null => {
    if (!size) return null;
    const started = performance.now();
    let tables: LayerTable[] = [];
    try {
      tables = layerTables(plot, { streams, message: messages.message }, tick);
      const compiled = compilePlot(plot, tables, DARK, size, { colors });
      return { tables, compiled, took: performance.now() - started };
    } catch (e) {
      return { tables, failure: e instanceof Error ? e.message : String(e), took: 0 };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plot, streams, messages, contents, tick, size, colors]);

  // While the messages of another tick load, the drawing stays: it would flash otherwise.
  const held = useRef<{ made: Made; plot: PlotDoc } | null>(null);
  const waiting = made?.compiled !== undefined && made.tables.some((t) => t.missing && !t.ticks?.length) && !error;
  const shown = waiting && held.current?.plot === plot ? held.current.made : made;
  if (made?.compiled && !waiting) held.current = { made, plot };

  const onPick = (picked: Picked | null) => {
    const row = picked?.row;
    if (picked?.shift) {
      const { summary, setPos } = useStore.getState();
      if (summary && row?.t !== undefined) setPos(posOfTick(summary, row.t));
    } else if (!row?.k || !row.e || (highlight?.kind === row.k && highlight.id === row.e)) setHighlight(null);
    else setHighlight({ kind: row.k, id: row.e });
  };
  const pending = loading || waiting;
  const { compiled, tables = [] } = shown ?? {};
  const missing = tables.reduce((sum, t) => sum + (t.missing ?? 0), 0);
  const ticks = ticksText(plot, tables);
  const said = compiled ? [...(ticks ? [`Drawn from ${ticks}.`] : []), ...compiled.notes] : [];
  const notes = said.length > 0 && <ul className="plot-notes muted small">{said.map((note) => <li key={note}>{note}</li>)}</ul>;

  return (
    <div className="panel plot-panel">
      <div className="panel-toolbar">
        <button title="Choose another view" onClick={() => update({ plot: undefined, editing: false, table: false })}>◂ Views</button>
        <button className={params.table ? undefined : "on"} aria-pressed={!params.table} onClick={() => update({ table: false })}>Chart</button>
        <button className={params.table ? "on" : undefined} aria-pressed={params.table} onClick={() => update({ table: true })}>Table</button>
        <button className={params.editing ? "on" : undefined} aria-pressed={params.editing} onClick={() => update({ editing: !params.editing })}>Edit</button>
        {compiled && size && <ExportMenu plot={plot} tables={tables} run={run} size={size} />}
        {compiled && !params.table && <Highlighter compiled={compiled} />}
        {highlight && <button title="Stop highlighting" onClick={() => setHighlight(null)}>{highlight.kind} {highlight.id} ✕</button>}
        {error && <span className="errors">{error}</span>}
      </div>
      <div className="plot-main">
        <div className="plot-area">
          {pending && !(compiled?.empty && !params.table) && (
            <span className="plot-loading muted small">loading{missing > 0 && ` ${missing} messages`}…</span>
          )}
          <div className="plot-box" ref={box}>
            {made?.failure !== undefined && <div className="report bad">This plot cannot be drawn: {made.failure}</div>}
            {compiled && params.table && <PlotTable plot={plot} tables={tables} />}
            {compiled && !params.table && !compiled.empty && (
              <VegaChart compiled={compiled} cursorTick={tick} highlight={highlight} label={plot.title || "plot"} onPick={onPick} onDrawn={(ms) => setCost(ms + (shown?.took ?? 0))} />
            )}
            {compiled?.empty && !params.table && (
              <div className="muted pad">
                <div>{pending || !listed ? "loading…" : plot.layers.length === 0 ? "This plot has no layers." : "There is nothing to draw at this tick."}</div>
                {!pending && listed && notes}
              </div>
            )}
          </div>
          {!(compiled?.empty && !params.table) && notes}
        </div>
        {params.editing && shown && (
          <Editor plot={plot} tables={tables} samples={samples} compiled={compiled} onChange={(next) => update({ plot: next })} />
        )}
      </div>
    </div>
  );
}

/** Plots of the run's messages: a gallery of ready-made views, then the plot chosen and its editor. */
export function PlotPanel(props: IDockviewPanelProps<Params>) {
  const [given, update] = usePanelParams<Params>(props, {});
  const params = readParams(given);
  const owner = useId();
  const runId = useStore((s) => s.runId);
  const plot = useMemo(() => readPlot(given.plot), [given.plot]);
  const title = plot?.title || "Plot";
  const { api } = props;
  const visible = useVisible(api);
  useEffect(() => api.setTitle(title), [api, title]);
  if (!runId) return <div className="panel muted">Select a run.</div>;
  if (plot) return <Plot key={runId} plot={plot} runId={runId} api={api} params={params} update={update} />;
  return (
    <Gallery
      runId={runId}
      owner={owner}
      visible={visible}
      focus={params.focus}
      onFocus={(focus) => update({ focus })}
      onOpen={(chosen, editing = false) => update({ plot: chosen, editing, table: false })}
    />
  );
}

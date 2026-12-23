import type { IDockviewPanelProps } from "dockview-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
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
import { layerTables, needsOf, streamsOf, type LayerTable } from "../viz/layers";
import { filtered } from "../viz/rows";
import { LIVE_MS, useHighlight, useRunMessages, useSamples, type RunMessages } from "../viz/runMessages";
import type { StreamIndex, Table } from "../viz/table";
import { DARK, LIGHT } from "../viz/theme";
import type { SavedView } from "../viz/savedViews";
import { VegaChart } from "../viz/VegaChart";
import { builtIn } from "../viz/views";
import { usePanelParams } from "./params";
import { Drawer, type DrawerState, type Steps } from "./plot/Drawer";
import { Gallery } from "./plot/Gallery";
import { adopted, kept, readLeft, recorded, redone, same, undone, type History, type Shown } from "./plot/history";
import type { StartState } from "./plot/Start";
import { Root } from "./plot/Root";
import { useEnlarge, type Enlarge } from "./plot/useEnlarge";

/** What a layout keeps of the panel. It may hold anything: read it with `readParams`. */
interface Params {
  /** A plot document (viz/doc.ts). */
  plot?: unknown;
  /** The document that the plot's view opened with. */
  original?: unknown;
  /** Changed plots, left for the gallery (plot/history.ts). */
  left?: unknown;
  /** The gallery shows the views of this source only. */
  focus?: unknown;
  /** Whether the settings were opened or closed by hand; else they are open where there is room. */
  editing?: unknown;
  table?: unknown;
}

const readParams = ({ left, focus, editing, table }: Params) => ({
  left: readLeft(left),
  focus: typeof focus === "string" ? focus : undefined,
  editing: typeof editing === "boolean" ? editing : undefined,
  table: table === true,
});

/** The size of an element, a little after it stops changing; none until it is `placed`. */
function useSize(placed = true) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    if (!ref.current || !placed) return;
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
  }, [placed]);
  return [ref, size] as const;
}

/** Loads the messages that a plot is made of. */
function useWanted({ messages }: RunMessages, plot: PlotDoc, streams: StreamIndex[], tick: number | null, owner: string): void {
  useEffect(() => {
    const streamOf = streamsOf(plot, streams);
    const wanted = plot.layers.flatMap((layer) => {
      const { stream, at, against } = needsOf(layer, streamOf, tick);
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
        <span className="muted" title="Filtered, but before the layer's statistic, bins and limits">{rows[at].rows.length} records behind the drawing</span>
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

/** Gives the panel the whole window, or back its place. */
function EnlargeButton({ enlarge: { on, set } }: { enlarge: Enlarge }) {
  return <button title={on ? "Back to its place among the other panels" : "Give the panel the whole window"} onClick={() => set(!on)}>{on ? "Smaller" : "Enlarge"}</button>;
}

/** The least a panel needs, in pixels, to have the settings beside its plot (as in styles.css) or below it. */
const ROOM = { width: 720, height: 640 };

/** Undoes and does again by the keyboard, unless a text is being typed: that has its own undo. */
function followKeys(event: KeyboardEvent, { undo, redo }: Steps): void {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key !== "z" && !(key === "y" && event.ctrlKey && !event.shiftKey)) return;
  const { target } = event;
  const typed = target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && ["text", "number", "search"].includes(target.type));
  if (typed && (target.dataset.shown === undefined || target.value !== target.dataset.shown)) return;
  event.preventDefault();
  (key === "y" || event.shiftKey ? redo : undo)?.();
}

function Plot({ api, enlarge, focused, plot, original, runId, params, steps, update, onViews, onSaved }: Pick<IDockviewPanelProps, "api"> & {
  enlarge: Enlarge;
  /** Whether the panel has the focus (plot/Root.tsx). */
  focused: RefObject<boolean>;
  plot: PlotDoc;
  /** What its view opened with. */
  original: PlotDoc | undefined;
  runId: string;
  params: ReturnType<typeof readParams>;
  steps: Steps;
  update: (patch: Partial<Params>) => void;
  onViews: () => void;
  onSaved: (view: SavedView, sent: PlotDoc) => void;
}) {
  const owner = useId();
  const run = useRunMessages(runId);
  const { messages, colors } = run;
  const visible = useVisible(api);
  const [panel, room] = useSize();
  // The drawing gets what the settings leave: it is measured once they are in their place.
  const [box, size] = useSize(room !== null);
  const [drawer, setDrawer] = useState<DrawerState>({ advanced: false });
  // In a small panel the settings would leave no room to see what they do: they enlarge it.
  const roomy = room !== null && (room.width >= ROOM.width || room.height >= ROOM.height);
  const adjusting = params.editing !== false && (roomy || enlarge.on || (!enlarge.inGrid && params.editing === true));
  const adjust = () => {
    update({ editing: !adjusting });
    if (adjusting) enlarge.set(false);
    else if (!roomy && enlarge.inGrid) enlarge.set(true);
  };
  // A panel made smaller may close them: the focus goes to the button that opens them again.
  const adjustButton = useRef<HTMLButtonElement>(null);
  const adjusted = useRef(adjusting);
  useLayoutEffect(() => {
    if (adjusted.current && !adjusting && focused.current && document.activeElement === document.body) adjustButton.current?.focus({ preventScroll: true });
    adjusted.current = adjusting;
  }, [adjusting, focused]);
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
  const samples = useSamples(run, `${owner} samples`, adjusting && visible);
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
  // Why it is empty: the messages have nothing, or the settings leave nothing of them.
  const hidden = () => plot.layers.every((layer) => layer.hidden)
    || (tables.some(({ table }) => table.rows.length > 0) && rowsBehind(plot, tables).every(({ rows }) => rows.length === 0));
  const { compiled, tables = [] } = shown ?? {};
  const missing = tables.reduce((sum, t) => sum + (t.missing ?? 0), 0);
  const ticks = ticksText(plot, tables);
  const said = compiled ? [...(ticks ? [`Drawn from ${ticks}.`] : []), ...compiled.notes] : [];
  // A small window of its own cannot be enlarged: with the settings open, the plot needs the room.
  const cramped = adjusting && !roomy && !enlarge.on;
  const notes = said.length > 0 && <ul className="plot-notes muted small">{said.map((note) => <li key={note}>{note}</li>)}</ul>;

  return (
    <Root element={panel} focused={focused} className="panel plot-panel" onKeyDown={(event) => followKeys(event, steps)}>
      <div className="panel-toolbar">
        <button title="Choose another view; what you changed here stays" onClick={onViews}>◂ Views</button>
        <button className={params.table ? undefined : "on"} aria-pressed={!params.table} onClick={() => update({ table: false })}>Chart</button>
        <button className={params.table ? "on" : undefined} aria-pressed={params.table} onClick={() => update({ table: true })}>Table</button>
        <button ref={adjustButton} className={adjusting ? "on" : undefined} aria-pressed={adjusting} title="The settings of the plot" onClick={adjust}>Adjust</button>
        {enlarge.inGrid && (adjusting || enlarge.on) && <EnlargeButton enlarge={enlarge} />}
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
                <div>{pending || !listed ? "loading…" : plot.layers.length === 0 ? "This plot has no layers." : hidden() ? "The settings hide all that there is." : "There is nothing to draw at this tick."}</div>
                {!pending && listed && notes}
              </div>
            )}
          </div>
          {!(compiled?.empty && !params.table) && !cramped && notes}
        </div>
        {adjusting && <Drawer plot={plot} original={original} tables={tables} samples={samples} compiled={compiled} steps={steps} state={drawer} onState={setDrawer} onSaved={onSaved} />}
      </div>
    </Root>
  );
}

/** Plots of the run's messages: a gallery of ready-made views, then the plot chosen and its settings. */
export function PlotPanel(props: IDockviewPanelProps<Params>) {
  const [given, update] = usePanelParams<Params>(props, {});
  const params = useMemo(() => readParams(given), [given]);
  const owner = useId();
  const runId = useStore((s) => s.runId);
  const plot = useMemo(() => readPlot(given.plot), [given.plot]);
  const original = useMemo(() => readPlot(given.original) ?? (plot ? builtIn(plot) : undefined), [given.original, plot]);
  const title = plot?.title || "Plot";
  const { api } = props;
  const visible = useVisible(api);
  const enlarge = useEnlarge(props);
  const focused = useRef(false);
  const [start, setStart] = useState<StartState>({});
  useEffect(() => api.setTitle(title), [api, title]);

  const [history, setHistory] = useState<History>({ past: [], future: [] });
  // What there is now, also for events that come before it is drawn; in the gallery, the plot that
  // was shown before it.
  const now = useRef<{ history: History; shown?: Shown }>({ history });
  const inGallery = useRef(!plot);
  inGallery.current = !plot;
  if (plot) now.current = { history, shown: { plot, original } };
  const show = (next: { history: History; shown: Shown } | undefined, patch: Partial<Params> = {}) => {
    if (!next) return;
    now.current = next;
    setHistory(next.history);
    update({ plot: next.shown.plot, original: next.shown.original, ...patch });
  };
  const step = (next: Shown, patch?: Partial<Params>) => show({ history: recorded(now.current.history, now.current.shown, next), shown: next }, patch);
  const open = (shown: Shown, patch?: Partial<Params>) => step(shown, { table: false, ...patch });
  const others = (shown: Shown) => params.left.filter((other) => other !== shown);

  // Another panel of its group may have the whole window: from each there is a way back.
  const smaller = enlarge.on && <EnlargeButton enlarge={enlarge} />;
  if (!runId) return <div className="panel muted">Select a run.{smaller}</div>;
  if (!plot) {
    return (
      <Gallery
        runId={runId} owner={owner} visible={visible} focused={focused} focus={params.focus} left={params.left} smaller={smaller} start={start} onStart={setStart}
        onFocus={(focus) => update({ focus })} onOpen={(chosen) => open({ plot: chosen, original: chosen })}
        onBack={(shown) => open(shown, { left: others(shown) })} onForget={(shown) => update({ left: others(shown) })}
      />
    );
  }
  /** The title of the plot that a step goes to, when it was opened as another. */
  const other = (to: Shown | undefined) => (to && !same(to.original, original) ? to.plot.title || "a plot" : undefined);
  const steps: Steps = {
    undoTo: other(history.past.at(-1)),
    redoTo: other(history.future[0]),
    change: (next) => step({ plot: next, original }),
    undo: history.past.length > 0 ? () => show(undone(now.current.history, now.current.shown!)) : undefined,
    redo: history.future.length > 0 ? () => show(redone(now.current.history, now.current.shown!)) : undefined,
    reset: original && !same(plot, original) ? () => step({ plot: original, original }) : undefined,
  };
  return (
    <Plot
      key={runId} api={api} enlarge={enlarge} focused={focused} plot={plot} original={original} runId={runId} params={params} steps={steps} update={update}
      onViews={() => {
        enlarge.set(false);
        update({ plot: undefined, original: undefined, left: kept(params.left, { plot, original }), table: false });
      }}
      onSaved={(view, sent) => {
        const { shown } = now.current;
        // Another view may have been opened meanwhile, or this one changed further.
        if (!view.plot || !shown || !same(shown.original, original)) return;
        const title = shown.plot.title === plot.title ? view.plot.title : shown.plot.title;
        const next = { history: adopted(now.current.history, shown.original, view.plot), shown: { plot: { ...shown.plot, title, saved: view.plot.saved }, original: view.plot } };
        if (!inGallery.current) return show(next);
        // Back at the views, the plot is no longer one that would be lost.
        now.current = next;
        setHistory(next.history);
        update((given) => ({ left: readLeft(given.left).filter((other) => !same({ ...other.plot, title: sent.title }, sent)) }));
      }}
    />
  );
}

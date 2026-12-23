import { useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import type { Compiled } from "../../viz/compile";
import type { PlotDoc } from "../../viz/doc";
import type { LayerTable } from "../../viz/layers";
import type { SavedView } from "../../viz/savedViews";
import { settingsOf } from "../../viz/settings";
import type { StreamSample } from "../../viz/views";
import { Editor } from "./Editor";
import { Action } from "./fields";
import { same } from "./history";
import { Quick } from "./Quick";
import { SaveView, type SaveForm } from "./SaveView";

/** What can be done with a panel's plot; a step that cannot be taken is undefined. */
export interface Steps {
  change: (plot: PlotDoc) => void;
  undo?: () => void;
  /** The plot that undoing goes back to, when it is another one. */
  undoTo?: string;
  redo?: () => void;
  redoTo?: string;
  reset?: () => void;
}

/** What the settings keep while they are closed, as they are when a panel is made smaller. */
export interface DrawerState {
  advanced: boolean;
  /** The form to save the plot with, while it is open. */
  form?: SaveForm;
  /** The view that was saved last. */
  saved?: { id: string; name: string };
}

/** The layers' tables, and the last that a layer had for one that has none now, as while it loads or is hidden. */
function useLastTables(plot: PlotDoc, tables: LayerTable[]): LayerTable[] {
  const last = useRef(new Map<string, LayerTable>());
  return useMemo(() => plot.layers.flatMap((layer, i) => {
    const made = tables[i];
    const id = JSON.stringify([layer.id, layer.source, layer.table, layer.derive]);
    if (made?.table.columns.length) last.current.set(id, made);
    return last.current.get(id) ?? made ?? { table: { name: layer.table, label: layer.table, columns: [], rows: [] } };
  }), [plot, tables]);
}

/** Beside a plot: what can be changed about it, and the ways back. */
export function Drawer({ plot, original, tables, samples, compiled, steps, state, onState, onSaved }: {
  plot: PlotDoc;
  /** What its view opened with. */
  original: PlotDoc | undefined;
  tables: LayerTable[];
  samples: StreamSample[];
  /** The drawing, unless it failed. */
  compiled: Compiled | undefined;
  steps: Steps;
  state: DrawerState;
  onState: Dispatch<SetStateAction<DrawerState>>;
  onSaved: (view: SavedView, sent: PlotDoc) => void;
}) {
  const { advanced, form, saved } = state;
  const body = useRef<HTMLDivElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const last = useLastTables(plot, tables);
  const settings = useMemo(() => settingsOf({ plot, tables: last, samples, compiled, original }), [plot, last, samples, compiled, original]);
  const { change, undo, undoTo, redo, redoTo, reset } = steps;
  const show = (all: boolean) => onState((now) => ({ ...now, advanced: all }));
  return (
    <div className="plot-drawer">
      <div className="plot-drawer-head">
        <div className="form-row">
          <button className={advanced ? undefined : "on"} aria-pressed={!advanced} onClick={() => show(false)}>Settings</button>
          <button className={advanced ? "on" : undefined} aria-pressed={advanced} title="Everything about the plot" onClick={() => show(true)}>Advanced</button>
          <span className="spacer" />
          <Action title={`Undo${undoTo ? `: back to “${undoTo}”` : ""} (Ctrl+Z or ⌘Z)`} does={undo}>Undo</Action>
          <Action title={`Redo${redoTo ? `: on to “${redoTo}”` : ""} (Ctrl+Y or ⇧⌘Z)`} does={redo}>Redo</Action>
        </div>
        <div className="form-row">
          <Action title="Back to what the view opened with; this can be undone" does={reset}>Reset view</Action>
          <button ref={saveButton} aria-expanded={form !== undefined} onClick={() => onState((now) => ({ ...now, form: now.form ? undefined : { id: {} } }))}>Save as a view…</button>
        </div>
        <div className="muted small" role="status">{saved && plot.saved?.id === saved.id && same(plot, original) && `Saved as “${saved.name}”.`}</div>
      </div>
      <div ref={body} className={advanced ? "plot-editor scroll" : "plot-editor plot-quick scroll"}>
        {form && (
          <SaveView
            plot={plot} original={original} form={form}
            onForm={(id, next) => {
              if (!next && body.current?.querySelector("form")?.contains(document.activeElement)) saveButton.current?.focus();
              onState((now) => (now.form?.id === id ? { ...now, form: next && { ...now.form, ...next } } : now));
            }}
            onSaved={(view, sent) => {
              onState((now) => ({ ...now, saved: { id: view.id, name: view.name } }));
              onSaved(view, sent);
            }}
          />
        )}
        <div className="plot-settings">
          {advanced
            ? <Editor plot={plot} original={original} tables={last} samples={samples} compiled={compiled} onChange={change} />
            : <Quick plot={plot} settings={settings} onChange={change} />}
        </div>
      </div>
    </div>
  );
}

import { useState } from "react";
import { kindsOf } from "../../viz/compare";
import { CATEGORIES, layerLabel, PANELS, PER_SIDE, type Compiled } from "../../viz/compile";
import { PLOT_STYLE, type Axis, type Layer, type PlotDoc, type Reference } from "../../viz/doc";
import type { LayerTable } from "../../viz/layers";
import { layerFor, nextId, usualStyle, type StreamSample } from "../../viz/views";
import { Check, Choice, Field, NumberField } from "./fields";
import { LayerEditor } from "./LayerEditor";

/** Without the fields that are undefined, so that the layout holds only what was chosen. */
function chosen<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function AxisEditor({ name, axis, discrete, ranked, panels, free, onAxis, onFree }: {
  name: "X" | "Y";
  axis: Axis;
  /** Whether it shows categories; unknown when nothing is drawn. */
  discrete: boolean | undefined;
  /** Whether the other axis has the numbers to order categories by. */
  ranked: boolean;
  /** Whether there are several panels. */
  panels: boolean;
  free: boolean;
  onAxis: (axis: Axis) => void;
  onFree: (free: boolean) => void;
}) {
  const set = (patch: Partial<Axis>) => onAxis(chosen({ ...axis, ...patch }));
  return (
    <details>
      <summary>{name} axis</summary>
      <div className="fields">
        <Field label={`${name} title`} type="text" value={axis.title} placeholder="the column's name" onCommit={(title) => set({ title: title || undefined })} />
        {discrete !== true && (
          <>
            <NumberField label={`${name} minimum`} value={axis.min} placeholder="auto" onCommit={(min) => set({ min })} />
            <NumberField label={`${name} maximum`} value={axis.max} placeholder="auto" onCommit={(max) => set({ max })} />
            <Check label="logarithmic" name={`${name} logarithmic`} checked={axis.log ?? false} onChange={(log) => set({ log: log || undefined })} />
          </>
        )}
        {discrete !== false && (
          <>
            <NumberField label={`${name} categories`} min={1} max={1000} step={1} value={axis.limit} placeholder={String(CATEGORIES)} onCommit={(limit) => set({ limit })} />
            {ranked && <Check label="categories by value" name={`${name} categories by value`} checked={axis.byValue ?? false} onChange={(byValue) => set({ byValue: byValue || undefined })} />}
          </>
        )}
        {panels && <Check label={discrete ? "own categories in each panel" : "own range in each panel"} name={`${name} range of each panel`} checked={free} onChange={onFree} />}
      </div>
    </details>
  );
}

function References({ references, onChange }: { references: Reference[]; onChange: (references: Reference[]) => void }) {
  const set = (i: number, reference: Reference) => onChange(references.map((r, n) => (n === i ? reference : r)));
  const axes = [{ value: "y", label: "at Y =" }, { value: "x", label: "at X =" }, { value: "diagonal", label: "X = Y" }];
  return (
    <details>
      <summary>Reference lines{references.length > 0 && ` (${references.length})`}</summary>
      {references.map((r, i) => (
        <div className="fields" key={i}>
          <Choice label={`Line ${i + 1}`} value={r.axis} options={axes} onChange={(axis) => set(i, axis === "diagonal" ? { axis } : { axis: axis as "x" | "y", at: r.axis === "diagonal" ? 0 : r.at })} />
          {r.axis !== "diagonal" && <NumberField label={`Line ${i + 1} at`} value={r.at} onCommit={(at) => at !== undefined && set(i, { ...r, at })} />}
          {r.axis !== "diagonal" && <Field label={`Line ${i + 1} label`} type="text" value={r.label} onCommit={(label) => set(i, chosen({ ...r, label: label || undefined }))} />}
          <button aria-label={`Remove line ${i + 1}`} onClick={() => onChange(references.filter((_, n) => n !== i))}>Remove</button>
        </div>
      ))}
      <button onClick={() => onChange([...references, { axis: "y", at: 0 }])}>Add a line</button>
    </details>
  );
}

/** The drawer beside a plot. Each change is given at once, as a new document. */
export function Editor({ plot, tables, samples, compiled, onChange }: {
  plot: PlotDoc;
  tables: LayerTable[];
  samples: StreamSample[];
  /** The drawing, unless it failed. */
  compiled: Compiled | undefined;
  onChange: (plot: PlotDoc) => void;
}) {
  const [opened, setOpened] = useState<string | undefined>(plot.layers[0]?.id);
  const set = (patch: Partial<PlotDoc>) => onChange({ ...plot, ...patch });
  const setLayers = (layers: Layer[]) => set({ layers });
  const setLayer = (id: string, patch: Partial<Layer>) => setLayers(plot.layers.map((l) => (l.id === id ? chosen({ ...l, ...patch }) : l)));
  const swap = (i: number, j: number) => {
    const layers = [...plot.layers];
    [layers[i], layers[j]] = [layers[j], layers[i]];
    setLayers(layers);
  };
  const add = () => {
    const like = plot.layers.find((l) => l.id === opened) ?? plot.layers[0];
    const sample = samples.find((s) => s.stream.source === like?.source) ?? samples[0];
    const table = sample?.tables.find((t) => t.name === like?.table) ?? sample?.tables[0];
    if (!sample || !table) return;
    const layer = { ...layerFor(sample, table), id: nextId(plot) };
    setLayers([...plot.layers, layer]);
    setOpened(layer.id);
  };
  const columns = [...new Set(tables.flatMap((t) => t.table.columns.map((c) => c.name)))];
  const roles = new Map<string, string>(tables.flatMap((t) => t.table.columns.flatMap((c) => (c.role ? [[`@${c.role}`, c.name] as const] : []))));
  const panels = (key: "wrap" | "column" | "row") => {
    const ref = plot.facet[key];
    return ref && (roles.get(ref) ?? ref);
  };
  // Wrapped panels exclude a grid of columns and rows.
  const setPanels = (key: "wrap" | "column" | "row", column: string | undefined) => {
    const others = key === "wrap" ? {} : { column: plot.facet.column, row: plot.facet.row };
    set({ facet: chosen({ limit: plot.facet.limit, ...(column === undefined && key === "wrap" ? { column: plot.facet.column, row: plot.facet.row } : others), [key]: column }) });
  };
  const several = Boolean(plot.facet.wrap ?? plot.facet.column ?? plot.facet.row);
  const setStyle = (patch: Partial<PlotDoc["style"]>) => set({ style: chosen({ ...plot.style, ...patch }) });
  const resetStyle = () => onChange({ ...plot, style: { ...PLOT_STYLE }, layers: plot.layers.map((l) => ({ ...l, style: usualStyle(plot, l) })) });

  return (
    <div className="plot-editor scroll">
      <Field label="Title" type="text" value={plot.title} onCommit={(title) => set({ title })} />
      <h4>Layers</h4>
      {plot.layers.map((layer, i) => (
        <div key={layer.id} className="plot-layer">
          <div className="plot-layer-head">
            <input type="checkbox" aria-label={`Show ${layerLabel(layer)}`} title="Show the layer" checked={!layer.hidden} onChange={(e) => setLayer(layer.id, { hidden: e.target.checked ? undefined : true })} />
            <button className="plot-layer-name" aria-expanded={layer.id === opened} onClick={() => setOpened(layer.id === opened ? undefined : layer.id)}>
              <span aria-hidden>{layer.id === opened ? "▾" : "▸"}</span> {layerLabel(layer)} <span className="muted">{layer.mark}</span>
            </button>
            <button aria-label={`Draw ${layerLabel(layer)} earlier`} title="Draw it below the one before" disabled={i === 0} onClick={() => swap(i, i - 1)}>↑</button>
            <button aria-label={`Draw ${layerLabel(layer)} later`} title="Draw it above the next" disabled={i === plot.layers.length - 1} onClick={() => swap(i, i + 1)}>↓</button>
            <button aria-label={`Remove ${layerLabel(layer)}`} title="Remove the layer" onClick={() => setLayers(plot.layers.filter((l) => l.id !== layer.id))}>✕</button>
          </div>
          {layer.id === opened && tables[i] && (
            <LayerEditor
              layer={layer} made={tables[i]} samples={samples} look={compiled?.looks[i]} colors={compiled?.colors} kinds={kindsIn(samples, layer)}
              onChange={(patch) => setLayer(layer.id, patch)}
              onColor={(name, color) => setStyle({ colors: { ...plot.style.colors, [name]: color } })}
            />
          )}
        </div>
      ))}
      <button onClick={add} disabled={samples.length === 0}>Add a layer</button>
      <h4>Panels</h4>
      <div className="fields">
        <Choice label="A panel for each" value={panels("wrap")} none="–" options={columns} onChange={(c) => setPanels("wrap", c)} />
        <Choice label="Columns by" value={panels("column")} none="–" options={columns} onChange={(c) => setPanels("column", c)} />
        <Choice label="Rows by" value={panels("row")} none="–" options={columns} onChange={(c) => setPanels("row", c)} />
        {several && (
          <NumberField
            label="Most panels" min={1} max={100} step={1} value={plot.facet.limit} placeholder={String(plot.facet.wrap ? PANELS : PER_SIDE)}
            onCommit={(limit) => set({ facet: chosen({ ...plot.facet, limit }) })}
          />
        )}
      </div>
      <h4>Axes</h4>
      <AxisEditor name="X" axis={plot.x} discrete={compiled?.discrete.x} ranked={!compiled?.discrete.y} panels={several} free={plot.freeX} onAxis={(x) => set({ x })} onFree={(freeX) => set({ freeX })} />
      <AxisEditor name="Y" axis={plot.y} discrete={compiled?.discrete.y} ranked={!compiled?.discrete.x} panels={several} free={plot.freeY} onAxis={(y) => set({ y })} onFree={(freeY) => set({ freeY })} />
      <References references={plot.references} onChange={(references) => set({ references })} />
      <h4>Look</h4>
      <div className="fields">
        <NumberField label="Text size" min={6} max={32} step={1} value={plot.style.fontSize} onCommit={(fontSize) => setStyle({ fontSize: fontSize ?? PLOT_STYLE.fontSize })} />
        <NumberField label="Panel height" min={60} max={2000} step={10} value={plot.style.height} placeholder="fits the tab" onCommit={(height) => setStyle({ height })} />
        <Check label="legend" checked={plot.style.legend} onChange={(legend) => setStyle({ legend })} />
        <Check label="grid" checked={plot.style.grid} onChange={(grid) => setStyle({ grid })} />
        <button onClick={resetStyle} title="Every layer and the plot get their first look again">Reset style</button>
      </div>
    </div>
  );
}

function kindsIn(samples: StreamSample[], layer: Layer): string[] {
  const table = samples.find((s) => s.stream.source === layer.source)?.tables.find((t) => t.name === layer.table);
  return table ? kindsOf(table) : [];
}

import { useState } from "react";
import { RAMPS, type Layer, type LayerStyle, type PlotDoc } from "../../viz/doc";
import { areaOf, diameterOf, painted, patched, type LayerRow, type Setting, type Settings } from "../../viz/settings";
import { fromView } from "../../viz/views";
import { Check, Choice, Color, Entry, NumberField, Slider, ValueList } from "./fields";

type Change = (plot: PlotDoc) => void;

function SettingField({ setting, onChange }: { setting: Setting; onChange: Change }) {
  const { label } = setting;
  switch (setting.kind) {
    case "choice":
      return <Choice label={label} value={setting.value} none={setting.none} options={setting.options} onChange={(value) => onChange(setting.set(value))} />;
    case "number":
      return <NumberField label={label} step={1} {...{ min: setting.min, max: setting.max, value: setting.value, placeholder: setting.placeholder }} onCommit={(value) => onChange(setting.set(value))} />;
    case "check":
      return <Check label={label} checked={setting.on} lacks={setting.lacks} onChange={(on) => onChange(setting.set(on))} />;
    case "values": {
      const { values, toggle, all, none } = setting;
      return (
        <div role="group" aria-label={label} className="plot-setting">
          <ValueList label={label} values={values} toggle={(value, on) => onChange(toggle(value, on))} all={all && (() => onChange(all()))} none={none && (() => onChange(none()))} />
        </div>
      );
    }
  }
}

/** One line for a layer; opened, how it looks. */
function LayerLine({ row, plot, opened, onOpen, onChange }: { row: LayerRow; plot: PlotDoc; opened: boolean; onOpen: () => void; onChange: Change }) {
  const patch = (change: (layer: Layer) => Partial<Layer>) => onChange(patched(plot, (l) => (l.id === row.id ? change(l) : undefined)));
  const style = (look: Partial<LayerStyle>) => patch((layer) => ({ style: { ...layer.style, ...look } }));
  const { name, color, ramp, size, width, opacity } = row;
  return (
    <div className="plot-layer">
      <div className="plot-layer-head">
        <input type="checkbox" aria-label={`Show ${name}`} checked={!row.hidden} onChange={(e) => patch(() => ({ hidden: e.target.checked ? undefined : true }))} />
        {color !== undefined && <Entry label={`Color of ${name}`} type="color" value={color} onCommit={(chosen) => onChange(painted(plot, row.id, chosen))} />}
        <button className="plot-layer-name" aria-expanded={opened} title="How it looks" onClick={onOpen}><span aria-hidden>{opened ? "▾" : "▸"}</span> {name}</button>
      </div>
      {opened && (
        <div className="plot-layer-body" role="group" aria-label={name}>
          {color === undefined && opacity === undefined && <div className="muted small">It is not drawn now.</div>}
          {color !== undefined && <Color label="Color" value={color} custom={false} onChange={(chosen) => onChange(painted(plot, row.id, chosen))} />}
          <div className="fields">
            {ramp !== undefined && <Choice label="Color ramp" value={ramp} options={[...RAMPS]} onChange={(next) => style({ ramp: next as LayerStyle["ramp"] })} />}
            {size !== undefined && <Slider label="Marker size" unit=" px" min={1} max={Math.max(20, diameterOf(size))} step={0.5} value={diameterOf(size)} onCommit={(diameter) => style({ size: areaOf(diameter) })} />}
            {width !== undefined && <Slider label="Line width" unit=" px" min={0} max={Math.max(8, width)} step={0.5} value={width} onCommit={(next) => style({ width: next })} />}
            {opacity !== undefined && <Slider label="Opacity" min={0.05} max={1} step={0.05} value={opacity} onCommit={(next) => style({ opacity: next })} />}
          </div>
        </div>
      )}
    </div>
  );
}

/** The settings that matter for a plot: what is shown first, then how it looks and is arranged. */
export function Quick({ plot, settings, onChange }: { plot: PlotDoc; settings: Settings; onChange: Change }) {
  const [opened, setOpened] = useState<string>();
  const { shown, look, arrangement, rows, colors } = settings;
  const fields = (list: Setting[]) => list.map((setting) => <SettingField key={setting.label} setting={setting} onChange={onChange} />);
  if (rows.length === 0) return <div className="muted">This plot draws nothing yet: add what to draw under Advanced.</div>;
  return (
    <>
      {shown.length > 0 && (
        <section>
          <h4>What is shown</h4>
          {fields(shown)}
        </section>
      )}
      <section>
        <h4>How it looks</h4>
        {fields(look)}
        {rows.map((row) => <LayerLine key={row.id} row={row} plot={plot} opened={row.id === opened} onOpen={() => setOpened(row.id === opened ? undefined : row.id)} onChange={onChange} />)}
        {colors.length > 0 && (
          <div className="plot-colors">
            {colors.map(({ name, color }) => (
              <div key={name} className="field-inline">
                <Entry label={`Color of ${name}`} type="color" value={color} onCommit={(chosen) => onChange({ ...plot, style: { ...plot.style, colors: { ...plot.style.colors, [name]: chosen } } })} /> {name}
              </div>
            ))}
          </div>
        )}
      </section>
      {arrangement.length > 0 && (
        // Where no view arranged the plot, that is what one wants to do next.
        <details open={!fromView(plot)}>
          <summary>Arrangement</summary>
          {fields(arrangement)}
        </details>
      )}
    </>
  );
}

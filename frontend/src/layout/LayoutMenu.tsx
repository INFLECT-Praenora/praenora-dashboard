import type { DockviewApi } from "dockview-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { PANELS } from "../panels/registry";
import { useStore } from "../state/store";
import { buildDefault, forgetLast, layoutFromFile, settled, toFile } from "./layouts";

/** The size of a panel's own window. A plot has its settings beside it (`ROOM` in PlotPanel.tsx). */
const SIZE = { width: 520, height: 360 };
const SIZES: Record<string, typeof SIZE> = { plot: { width: 860, height: 560 } };

export function LayoutMenu({ dock }: { dock: DockviewApi | null }) {
  const setError = useStore((s) => s.setError);
  const [names, setNames] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const refresh = () => api.layouts().then((l) => setNames(l.map((x) => x.name)), setError);
  useEffect(() => {
    if (open) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!dock) return null;
  const save = async () => {
    if (!name) return;
    try {
      await api.saveLayout(name, settled(dock.toJSON()));
      await refresh();
    } catch (e) {
      setError(e);
    }
  };
  const load = async (n: string) => {
    try {
      dock.fromJSON(settled((await api.layout(n)).layout as Parameters<DockviewApi["fromJSON"]>[0]));
      setName(n);
    } catch (e) {
      setError(e);
    }
  };
  const exportFile = () => {
    const blob = new Blob([toFile(name || "layout", dock.toJSON())], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${name || "layout"}.layout.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importFile = async (f: File) => {
    try {
      const doc = layoutFromFile(await f.text());
      dock.fromJSON(doc.layout);
      setName(doc.name);
    } catch (e) {
      setError(e);
    }
  };
  const addPanel = (component: string) => {
    const id = `${component}-${Date.now().toString(36)}`;
    dock.addPanel({ id, component, title: PANELS[component].title, floating: SIZES[component] ?? SIZE });
  };

  return (
    <div className="menu">
      <button onClick={() => setOpen(!open)}>Layout ▾</button>
      {open && (
        <div className="menu-pop" onMouseLeave={() => setOpen(false)}>
          <div className="form-row">
            <input placeholder="layout name" value={name} onChange={(e) => setName(e.target.value)} />
            <button disabled={!name} onClick={save}>Save</button>
          </div>
          <div className="menu-section">Saved layouts</div>
          {names.length === 0 && <div className="muted small">none yet</div>}
          {names.map((n) => (
            <div key={n} className="menu-item">
              <span onClick={() => load(n)}>{n}</span>
              <button className="small" onClick={() => api.deleteLayout(n).then(refresh, setError)}>✕</button>
            </div>
          ))}
          <div className="menu-section">Add a panel</div>
          <div className="chips">
            {Object.entries(PANELS).map(([k, p]) => (
              <button key={k} className="chip" onClick={() => addPanel(k)}>{p.title}</button>
            ))}
          </div>
          <div className="menu-section">File</div>
          <div className="form-row">
            <button onClick={exportFile}>Export…</button>
            <button onClick={() => file.current?.click()}>Import…</button>
            <button onClick={() => { forgetLast(); buildDefault(dock); }}>Reset</button>
          </div>
          <input ref={file} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
        </div>
      )}
    </div>
  );
}

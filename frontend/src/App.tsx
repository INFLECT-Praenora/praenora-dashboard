import { DockviewReact, themeDark, type DockviewApi, type DockviewReadyEvent } from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { useCallback, useEffect, useState } from "react";
import { api, token } from "./api/client";
import { PlaybackBar } from "./components/PlaybackBar";
import { buildDefault, loadLast, saveLast } from "./layout/layouts";
import { LayoutMenu } from "./layout/LayoutMenu";
import { COMPONENTS } from "./panels/registry";
import { useStore } from "./state/store";

function TokenPrompt() {
  const [value, setValue] = useState("");
  const setNeedsToken = useStore((s) => s.setNeedsToken);
  return (
    <div className="token">
      <input type="password" placeholder="access token" value={value} onChange={(e) => setValue(e.target.value)} />
      <button onClick={() => { token.set(value); setNeedsToken(false); location.reload(); }}>Use token</button>
    </div>
  );
}

export function App() {
  const [dock, setDock] = useState<DockviewApi | null>(null);
  const { error, setError, needsToken, run } = useStore();
  const state = useStore((s) => s.summary?.state ?? s.run?.state);

  useEffect(() => {
    api.info().catch(setError);
  }, [setError]);

  const onReady = useCallback((event: DockviewReadyEvent) => {
    const last = loadLast();
    try {
      if (last) event.api.fromJSON(last);
      else buildDefault(event.api);
    } catch {
      buildDefault(event.api);
    }
    event.api.onDidLayoutChange(() => saveLast(event.api.toJSON()));
    setDock(event.api);
  }, []);

  return (
    <div className="app">
      <header>
        <span className="brand">Praenora</span>
        <span className="run-name" title={run?.id}>
          {run ? `${run.name} · ${state}` : "no run selected"}
        </span>
        <PlaybackBar />
        <span className="spacer" />
        {needsToken && <TokenPrompt />}
        <LayoutMenu dock={dock} />
      </header>
      {error && (
        <div className="error-bar" onClick={() => setError(null)} title="dismiss">
          {error} <span className="muted">✕</span>
        </div>
      )}
      <main>
        <DockviewReact components={COMPONENTS} onReady={onReady} theme={themeDark} />
      </main>
    </div>
  );
}

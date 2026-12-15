import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { ReleaseView, RuntimeEntry } from "../api/types";
import { PathInput } from "../components/PathInput";
import { useStore } from "../state/store";

export function RuntimesPanel() {
  const { runtimes, workspaces, refreshRuntimes, refreshWorkspaces, setError } = useStore();
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [releases, setReleases] = useState<{ platform: string; releases: ReleaseView[] } | null>(null);
  const [withExamples, setWithExamples] = useState(true);

  useEffect(() => {
    void refreshRuntimes();
    void refreshWorkspaces();
  }, [refreshRuntimes, refreshWorkspaces]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await fn();
      await refreshRuntimes();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const addExamples = (r: RuntimeEntry, root: string) =>
    act("examples", async () => {
      await api.createWorkspace({ name: `${r.name} examples`, root, module_paths: [], provider_paths: [], catalog_paths: [] });
      await refreshWorkspaces();
    });

  return (
    <div className="panel scroll">
      <h3>Runtimes</h3>
      <table className="data">
        <thead>
          <tr><th>Name</th><th>Version</th><th>Kind</th><th>Support</th><th>Features</th><th /></tr>
        </thead>
        <tbody>
          {runtimes.map((r) => (
            <tr key={r.id} title={r.binary}>
              <td>{r.name}{r.status !== "ok" && <span className="badge critical"> {r.status}</span>}</td>
              <td>{r.label}</td>
              <td>{r.kind}</td>
              <td><span className={`badge ${r.support ?? ""}`}>{r.support ?? "?"}</span></td>
              <td className="chips">
                {r.info &&
                  Object.entries(r.info.capabilities)
                    .filter(([, on]) => on)
                    .map(([k]) => <span key={k} className="chip">{k}</span>)}
              </td>
              <td className="actions">
                {r.examples && !workspaces.some((w) => w.root === r.examples) && (
                  <button disabled={!!busy} title={r.examples} onClick={() => void addExamples(r, r.examples!)}>
                    Add examples workspace
                  </button>
                )}
                <button disabled={!!busy} onClick={() => act("refresh", () => api.refreshRuntime(r.id))}>Re-probe</button>
                <button disabled={!!busy} onClick={() => act("remove", () => api.removeRuntime(r.id))}>Remove</button>
              </td>
            </tr>
          ))}
          {runtimes.length === 0 && (
            <tr><td colSpan={6} className="muted">No runtimes yet: register a local build or install a release.</td></tr>
          )}
        </tbody>
      </table>
      {runtimes.some((r) => r.error) && (
        <ul className="errors">{runtimes.filter((r) => r.error).map((r) => <li key={r.id}>{r.name}: {r.error}</li>)}</ul>
      )}

      <h4>Register a local build</h4>
      <div className="form-row">
        <PathInput placeholder="build directory, install prefix or bin/praenora" value={path} onChange={setPath} />
        <input placeholder="name (optional)" value={name} onChange={(e) => setName(e.target.value)} className="short" />
        <button disabled={!path || !!busy} onClick={() => act("add", () => api.addRuntime(path, name || undefined)).then(() => setPath(""))}>
          Register
        </button>
      </div>

      <h4>
        Releases{" "}
        <button disabled={!!busy} onClick={() => act("releases", async () => setReleases(await api.releases(true)))}>
          {releases ? "Refresh" : "Check GitHub"}
        </button>{" "}
        <label className="muted" title="Install a release's example modules and workflows with its runtime (from v0.3.0)">
          <input type="checkbox" checked={withExamples} onChange={(e) => setWithExamples(e.target.checked)} /> with examples
        </label>
      </h4>
      {releases && (
        <table className="data">
          <thead><tr><th>Version</th><th>Published</th><th>Archive ({releases.platform})</th><th>Examples</th><th /></tr></thead>
          <tbody>
            {releases.releases.map((r) => (
              <tr key={r.version}>
                <td>{r.version}{r.prerelease && " (pre-release)"}</td>
                <td>{r.published_at?.slice(0, 10)}</td>
                <td>{r.asset ? `${r.asset.name} (${(r.asset.size / 1e6).toFixed(1)} MB)` : "none for this platform"}</td>
                <td>{r.examples ? `${r.examples.name} (${(r.examples.size / 1e6).toFixed(1)} MB)` : <span className="muted">none</span>}</td>
                <td>
                  {r.installed ? (
                    <span className="muted">installed</span>
                  ) : (
                    <button disabled={!r.asset || !!busy} onClick={() => act("install", () => api.installRelease(r.version, withExamples && !!r.examples))}>
                      {busy === "install" ? "Installing…" : "Install"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

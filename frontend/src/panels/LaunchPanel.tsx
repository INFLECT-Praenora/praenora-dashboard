import { useEffect, useState } from "react";
import { api, type WorkspaceBody } from "../api/client";
import type { ConfigEntry, ErrorDoc, RunOverrides } from "../api/types";
import { PathInput } from "../components/PathInput";
import { useStore } from "../state/store";

const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

function WorkspaceForm({ onDone }: { onDone: () => void }) {
  const { setError, refreshWorkspaces } = useStore();
  const [form, setForm] = useState({ name: "", root: "", modules: "", providers: "", catalogs: "" });
  const save = async () => {
    const body: WorkspaceBody = {
      name: form.name,
      root: form.root,
      module_paths: lines(form.modules),
      provider_paths: lines(form.providers),
      catalog_paths: lines(form.catalogs),
    };
    try {
      await api.createWorkspace(body);
      await refreshWorkspaces();
      onDone();
    } catch (e) {
      setError(e);
    }
  };
  const set = (key: keyof typeof form) => (value: string) => setForm({ ...form, [key]: value });
  const field = (key: keyof typeof form, label: string, kind: "text" | "path" | "paths" = "text") => (
    <label className="field">
      <span>{label}</span>
      {kind === "text" ? (
        <input value={form[key]} onChange={(e) => set(key)(e.target.value)} />
      ) : (
        <PathInput value={form[key]} onChange={set(key)} multi={kind === "paths"} base={kind === "paths" ? form.root : undefined} />
      )}
    </label>
  );
  return (
    <div className="card">
      {field("name", "Name")}
      {field("root", "Root directory (workflow configurations)", "path")}
      {field("modules", "Module search paths, one per line (relative to the root or absolute)", "paths")}
      {field("providers", "Provider search paths", "paths")}
      {field("catalogs", "Catalog paths", "paths")}
      <div className="form-row">
        <button disabled={!form.name || !form.root} onClick={save}>Add workspace</button>
        <button onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

export function LaunchPanel() {
  const { workspaces, runtimes, refreshWorkspaces, refreshRuntimes, refreshRuns, selectRun, setError } = useStore();
  const [wsId, setWsId] = useState("");
  const [runtimeId, setRuntimeId] = useState("");
  const [configs, setConfigs] = useState<ConfigEntry[]>([]);
  const [config, setConfig] = useState("");
  const [adding, setAdding] = useState(false);
  const [overrides, setOverrides] = useState<RunOverrides>({ trace_messages: true, trace_timings: true });
  const [report, setReport] = useState<{ ok: boolean; text: string; diagnostics?: ErrorDoc["diagnostics"] } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void refreshWorkspaces();
    void refreshRuntimes();
  }, [refreshWorkspaces, refreshRuntimes]);
  useEffect(() => {
    if (!wsId && workspaces.length) setWsId(workspaces[0].id);
  }, [workspaces, wsId]);
  useEffect(() => {
    if (!runtimeId && runtimes.length) setRuntimeId(runtimes.find((r) => r.status === "ok")?.id ?? runtimes[0].id);
  }, [runtimes, runtimeId]);
  useEffect(() => {
    setConfigs([]);
    setConfig("");
    if (!wsId) return;
    api.configs(wsId).then((list) => {
      setConfigs(list);
      if (list.length) setConfig(list[0].path);
    }, setError);
  }, [wsId, setError]);

  const runtime = runtimes.find((r) => r.id === runtimeId);
  const canTime = runtime?.info?.capabilities.trace_timings ?? false;

  const validate = async () => {
    setBusy(true);
    try {
      const result = await api.validate(wsId, config, runtimeId);
      setReport({ ok: true, text: `valid (${result.diagnostics.length} notes)` });
    } catch (e) {
      const detail = (e as { detail?: ErrorDoc }).detail;
      setReport({ ok: false, text: e instanceof Error ? e.message : String(e), diagnostics: detail?.diagnostics });
    } finally {
      setBusy(false);
    }
  };

  const launch = async () => {
    setBusy(true);
    try {
      const run = await api.startRun({ runtime_id: runtimeId, workspace_id: wsId, config, overrides });
      await refreshRuns();
      await selectRun(run.id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const num = (v: string) => (v === "" ? null : Number(v));

  return (
    <div className="panel scroll">
      <h3>Launch a run</h3>
      <label className="field">
        <span>Workspace</span>
        <div className="form-row">
          <select value={wsId} onChange={(e) => setWsId(e.target.value)}>
            {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <button onClick={() => setAdding(!adding)}>{adding ? "Close" : "New…"}</button>
          {wsId && (
            <button onClick={() => api.deleteWorkspace(wsId).then(() => { setWsId(""); return refreshWorkspaces(); }, setError)}>
              Remove
            </button>
          )}
        </div>
      </label>
      {adding && <WorkspaceForm onDone={() => setAdding(false)} />}
      <label className="field">
        <span>Configuration</span>
        <select value={config} onChange={(e) => setConfig(e.target.value)}>
          {configs.map((c) => (
            <option key={c.path} value={c.path}>
              {c.path} — {c.workflow?.name}@{c.workflow?.version}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Runtime</span>
        <select value={runtimeId} onChange={(e) => setRuntimeId(e.target.value)}>
          {runtimes.map((r) => (
            <option key={r.id} value={r.id} disabled={r.status !== "ok"}>
              {r.name} — {r.label} ({r.support})
            </option>
          ))}
        </select>
      </label>
      <div className="form-grid">
        <label className="field"><span>Ticks</span>
          <input type="number" min={0} placeholder="config" value={overrides.ticks ?? ""} onChange={(e) => setOverrides({ ...overrides, ticks: num(e.target.value) })} />
        </label>
        <label className="field"><span>Seed</span>
          <input type="number" min={0} placeholder="config" value={overrides.seed ?? ""} onChange={(e) => setOverrides({ ...overrides, seed: num(e.target.value) })} />
        </label>
        <label className="field"><span>Isolation</span>
          <select value={overrides.isolation ?? ""} onChange={(e) => setOverrides({ ...overrides, isolation: (e.target.value || null) as RunOverrides["isolation"] })}>
            <option value="">config</option>
            <option value="in-process">in-process</option>
            <option value="process">process</option>
          </select>
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={overrides.trace_messages} onChange={(e) => setOverrides({ ...overrides, trace_messages: e.target.checked })} />
        Trace messages (needed to inspect the data between steps; large for long runs)
      </label>
      <label className="check" title={canTime ? "" : "this runtime cannot write a timing profile"}>
        <input type="checkbox" disabled={!canTime} checked={canTime && overrides.trace_timings} onChange={(e) => setOverrides({ ...overrides, trace_timings: e.target.checked })} />
        Timing profile {canTime ? "" : "(not supported by this runtime)"}
      </label>
      <div className="form-row">
        <button disabled={!config || !runtimeId || busy} onClick={validate}>Validate</button>
        <button className="primary" disabled={!config || !runtimeId || busy} onClick={launch}>Launch</button>
      </div>
      {report && (
        <div className={`report ${report.ok ? "ok" : "bad"}`}>
          {report.text}
          {report.diagnostics && (
            <ul>{report.diagnostics.map((d, i) => <li key={i}>{d.severity} {d.code}: {d.message}</li>)}</ul>
          )}
        </div>
      )}
    </div>
  );
}

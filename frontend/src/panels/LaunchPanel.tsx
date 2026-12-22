import { useEffect, useState } from "react";
import { api, type WorkspaceBody } from "../api/client";
import type { ConfigEntry, ErrorDoc, RunCwd, RunOverrides, Workspace } from "../api/types";
import { PathInput } from "../components/PathInput";
import { useStore } from "../state/store";

const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

const RUN_CWD_NOTE: Record<RunCwd, string> = {
  run: "Runs start in their own run directory, where the dashboard keeps their files.",
  config:
    "Runs start in the configuration's directory, as praenora run started there from the command line " +
    "does, for modules that resolve relative paths against the current directory, as those written for " +
    "runtimes before v0.4.0 do (from v0.4.0 the runtime tells modules the configuration's directory). The " +
    "server must be able to write there: what runs write there stays in the workspace, shared by the runs " +
    "of its configurations in that directory, even those running at once.",
};

/** Adds a workspace, or edits `initial`. */
function WorkspaceForm({ initial, onDone }: { initial?: Workspace; onDone: () => void }) {
  const { setError, refreshWorkspaces } = useStore();
  const [form, setForm] = useState({
    name: initial?.name ?? "",
    root: initial?.root ?? "",
    modules: initial?.module_paths.join("\n") ?? "",
    providers: initial?.provider_paths.join("\n") ?? "",
    catalogs: initial?.catalog_paths.join("\n") ?? "",
  });
  const [runCwd, setRunCwd] = useState<RunCwd>(initial?.run_cwd ?? "run");
  const save = async () => {
    const body: WorkspaceBody = {
      name: form.name,
      root: form.root,
      module_paths: lines(form.modules),
      provider_paths: lines(form.providers),
      catalog_paths: lines(form.catalogs),
      run_cwd: runCwd,
    };
    try {
      await (initial ? api.updateWorkspace(initial.id, body) : api.createWorkspace(body));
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
      <label className="field">
        <span>Start runs in</span>
        <select value={runCwd} onChange={(e) => setRunCwd(e.target.value as RunCwd)}>
          <option value="run">the run's directory (default)</option>
          <option value="config">the configuration's directory</option>
        </select>
      </label>
      <div className="muted small">{RUN_CWD_NOTE[runCwd]}</div>
      <div className="form-row">
        <button disabled={!form.name || !form.root} onClick={save}>{initial ? "Save workspace" : "Add workspace"}</button>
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
  const [editing, setEditing] = useState<"new" | "selected" | null>(null);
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

  const workspace = workspaces.find((w) => w.id === wsId);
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
          <button onClick={() => setEditing(editing === "new" ? null : "new")}>{editing === "new" ? "Close" : "New…"}</button>
          {workspace && (
            <button onClick={() => setEditing(editing === "selected" ? null : "selected")}>
              {editing === "selected" ? "Close" : "Edit…"}
            </button>
          )}
          {wsId && (
            <button onClick={() => api.deleteWorkspace(wsId).then(() => { setWsId(""); setEditing(null); return refreshWorkspaces(); }, setError)}>
              Remove
            </button>
          )}
        </div>
      </label>
      {workspace?.run_cwd === "config" && editing !== "selected" && <div className="muted small">{RUN_CWD_NOTE.config}</div>}
      {editing === "new" && <WorkspaceForm onDone={() => setEditing(null)} />}
      {editing === "selected" && workspace && <WorkspaceForm key={workspace.id} initial={workspace} onDone={() => setEditing(null)} />}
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

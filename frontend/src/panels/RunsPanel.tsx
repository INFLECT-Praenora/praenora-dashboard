import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { Attachment } from "../api/types";
import { PathInput } from "../components/PathInput";
import { STATE_COLOR } from "../components/theme";
import { useStore } from "../state/store";

export function RunsPanel() {
  const { runs, runId, refreshRuns, selectRun, setError } = useStore();
  const [path, setPath] = useState("");
  const [address, setAddress] = useState("");
  const [secret, setSecret] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  useEffect(() => {
    const refresh = () => {
      void refreshRuns();
      api.attachments().then(setAttachments, () => undefined);
    };
    refresh();
    const timer = setInterval(refresh, 3000);
    return () => clearInterval(timer);
  }, [refreshRuns]);

  const act = (fn: () => Promise<unknown>) => fn().then(() => refreshRuns(), setError);

  return (
    <div className="panel scroll">
      <h3>Runs</h3>
      <table className="data selectable">
        <thead><tr><th>Run</th><th>Workflow</th><th>State</th><th>Started</th><th /></tr></thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} className={r.id === runId ? "selected" : undefined} onClick={() => void selectRun(r.id)}>
              <td title={r.id}>{r.name}<div className="muted small">{r.id}{r.source !== "dashboard" && ` · ${r.source}`}</div></td>
              <td>
                {r.workflow ? `${r.workflow.name}@${r.workflow.version}` : r.config}
                {r.cwd && r.cwd !== r.dir && <div className="muted small">started in {r.cwd}</div>}
                {!!r.linked_outside?.length && (
                  <div className="small bad" title="Import a directory that holds the run's files themselves">
                    {`not read: ${r.linked_outside.join(", ")} (${r.linked_outside.length > 1 ? "links" : "a link"} to outside the run's directory)`}
                  </div>
                )}
              </td>
              <td>
                <span className="dot" style={{ background: STATE_COLOR[r.state] ?? "#6b6b6b" }} />
                {r.state}{r.live && " (live)"}
                {r.error && <div className="small bad" title={JSON.stringify(r.error, null, 1)}>{r.error.name}: {r.error.message}</div>}
              </td>
              <td className="small">{(r.started_at ?? r.created_at).replace("T", " ").slice(0, 19)}</td>
              <td className="actions" onClick={(e) => e.stopPropagation()}>
                {r.live ? (
                  <button onClick={() => act(() => api.stopRun(r.id))}>Stop</button>
                ) : (
                  <button onClick={() => act(async () => { if (r.id === runId) await selectRun(null); await api.deleteRun(r.id); })}>Delete</button>
                )}
              </td>
            </tr>
          ))}
          {runs.length === 0 && <tr><td colSpan={5} className="muted">No runs yet.</td></tr>}
        </tbody>
      </table>
      <h4>Import a run</h4>
      <div className="form-row">
        <PathInput placeholder="a run directory (run.log, out/) or a runtime output directory" value={path} onChange={setPath} />
        <button disabled={!path} onClick={() => act(async () => { const r = await api.importRun(path); setPath(""); await selectRun(r.id); })}>
          Import
        </button>
      </div>
      <h4>Attach to a runtime server</h4>
      <div className="muted small">
        Follow the runs of <code>praenora serve</code> or <code>praenora run --listen</code> through its control API.
      </div>
      <div className="form-row">
        <input placeholder="http://127.0.0.1:7070" value={address} onChange={(e) => setAddress(e.target.value)} />
        <input type="password" className="short" placeholder="read token (optional)" value={secret} onChange={(e) => setSecret(e.target.value)} />
        <button
          disabled={!address}
          onClick={() => act(async () => { setAttachments([...attachments, await api.attach(address, secret || undefined)]); setSecret(""); })}
        >
          Attach
        </button>
      </div>
      {attachments.map((a) => (
        <div key={a.id} className="form-row">
          <span className="dot" style={{ background: a.error ? "#dc3c3d" : "#0aac23" }} />
          <span>{a.address}</span>
          <span className="muted small">{a.error ? `unreachable: ${a.error}` : `${a.runs.length} run(s)`}</span>
          <span className="spacer" />
          <button onClick={() => act(async () => { await api.detach(a.id); setAttachments(attachments.filter((x) => x.id !== a.id)); })}>
            Detach
          </button>
        </div>
      ))}
    </div>
  );
}

import { fmtNs, STATE_COLOR, stepColor } from "../components/theme";
import { useFocus, useStore } from "../state/store";

export function StepsPanel() {
  const summary = useStore((s) => s.summary);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const focus = useFocus();
  if (!summary) return <div className="panel muted">Select a run.</div>;
  const status = new Map((summary.status?.steps ?? []).map((s) => [s.step, s]));
  const atTick = new Map(
    (summary.ticks.find((t) => t.tick === focus.tick)?.invocations ?? []).map((i) => [i.step, i.duration_ns]),
  );
  const wf = summary.status?.workflow;
  return (
    <div className="panel scroll">
      <div className="panel-toolbar">
        <span>
          <span className="dot" style={{ background: STATE_COLOR[summary.state] ?? "#6b6b6b" }} />
          {summary.state}
          {wf?.health && ` · health ${wf.health}`} · {summary.ticks.filter((t) => t.duration_ns !== null).length} ticks
        </span>
      </div>
      {summary.error && <div className="report bad">{summary.error.name}: {summary.error.message}</div>}
      <table className="data selectable">
        <thead>
          <tr>
            <th>Step</th><th>Module</th><th>State</th><th className="num">Calls</th><th className="num">Failed</th>
            <th className="num">At tick {focus.tick ?? "–"}</th><th className="num">Mean</th><th className="num">Max</th>
          </tr>
        </thead>
        <tbody>
          {summary.schedule.map((step) => {
            const stats = summary.steps[step];
            const st = status.get(step);
            const failed = (st?.failed ?? 0) + (st?.timed_out ?? 0) + (st?.cancelled ?? 0);
            return (
              <tr key={step} className={selection?.id === step ? "selected" : undefined} onClick={() => select({ kind: "step", id: step })}>
                <td>
                  <span className="swatch" style={{ background: stepColor(step, summary.schedule) }} />
                  {step}
                  {focus.step === step && <span className="badge running"> {focus.executing ? "executing" : "cursor"}</span>}
                </td>
                <td className="small">{stats?.module ?? (st ? `${st.module_name}@${st.module_version}` : "")}</td>
                <td>{st?.state ?? "–"}</td>
                <td className="num">{stats?.count ?? 0}</td>
                <td className={`num ${failed ? "bad" : ""}`}>{failed}</td>
                <td className="num">{fmtNs(atTick.get(step))}</td>
                <td className="num">{stats && stats.count ? fmtNs(Math.round(stats.total_ns / stats.count)) : "–"}</td>
                <td className="num">{fmtNs(stats?.max_ns)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {[...status.values()].filter((s) => s.last_error).map((s) => (
        <div key={s.step} className="report bad">{s.step}: {s.last_error?.name} {s.last_error?.message}</div>
      ))}
    </div>
  );
}

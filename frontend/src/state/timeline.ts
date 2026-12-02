// Mirror of the server's RunTimeline.apply (src/praenora_dashboard/runs/timeline.py) for the
// summary a client holds: applied to the events of the run's stream.
import type { RunEvent, StepStats, Summary, TickSummary } from "../api/types";

const FINISHED = new Set(["completed", "stopped", "failed"]);

export function applyEvents(summary: Summary, events: RunEvent[]): Summary {
  if (events.length === 0) return summary;
  const ticks = new Map<number, TickSummary>(summary.ticks.map((t) => [t.tick, t]));
  const touched = new Set<number>();
  const steps: Record<string, StepStats> = { ...summary.steps };
  const out: Summary = { ...summary, steps, schedule: [...summary.schedule] };

  const tick = (n: number): TickSummary => {
    let t = ticks.get(n);
    if (!touched.has(n)) {
      t = t
        ? { ...t, invocations: [...t.invocations] }
        : { tick: n, logical_time: null, duration_ns: null, rel_end_ns: null, invocations: [] };
      ticks.set(n, t);
      touched.add(n);
    }
    return t!;
  };

  for (const e of events) {
    switch (e.kind) {
      case "log":
        out.log_count += 1;
        break;
      case "run.state":
        out.state = e.state;
        if (e.state === "starting") out.started_at = out.started_at ?? e.at ?? null;
        if (FINISHED.has(e.state)) {
          out.finished_at = e.at ?? null;
          out.error = e.error ?? out.error;
        }
        break;
      case "step.ready":
        if (!out.schedule.includes(e.step)) out.schedule.push(e.step);
        steps[e.step] = { ...(steps[e.step] ?? emptyStats()), module: e.module ?? null };
        break;
      case "invocation": {
        tick(e.tick).invocations.push({
          step: e.step,
          module: e.module ?? null,
          duration_ns: e.duration_ns,
          rel_end_ns: e.rel_end_ns ?? 0,
        });
        const s = { ...(steps[e.step] ?? emptyStats()) };
        s.module = e.module ?? s.module;
        s.count += 1;
        s.total_ns += e.duration_ns;
        s.min_ns = Math.min(s.min_ns || e.duration_ns, e.duration_ns);
        s.max_ns = Math.max(s.max_ns || 0, e.duration_ns);
        steps[e.step] = s;
        if (["starting", "ready", "created"].includes(out.state)) out.state = "running";
        break;
      }
      case "tick": {
        const t = tick(e.tick);
        t.logical_time = e.logical_time ?? null;
        t.duration_ns = e.duration_ns;
        t.rel_end_ns = e.rel_end_ns;
        break;
      }
      case "status": {
        out.status = e.snapshot;
        const state = e.snapshot.workflow?.state;
        if (state && !FINISHED.has(out.state)) out.state = state;
        break;
      }
      case "message":
        out.message_count += 1;
        break;
      case "active":
        out.active = { kind: "active", phase: e.phase, tick: e.tick, step: e.step };
        break;
      case "timings":
        out.has_timings = e.spans > 0;
        break;
    }
  }
  out.ticks = [...ticks.values()].sort((a, b) => a.tick - b.tick);
  return out;
}

function emptyStats(): StepStats {
  return { module: null, count: 0, total_ns: 0, min_ns: null, max_ns: null };
}

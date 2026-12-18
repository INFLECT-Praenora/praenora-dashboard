// Bars for the timeline panel: from log events (every runtime) or the timing profile (runtime v0.3.0+).
import type { Summary, TimingProfile } from "../api/types";
import { fmtNs, OTHER, SERIES, stepColor } from "../components/theme";

export interface Bars {
  lanes: string[];
  bars: Bar[];
  /** Microseconds at the left edge of the window. */
  origin: number;
}

export interface Bar {
  lane: number;
  start: number; // microseconds
  end: number;
  depth: number;
  name: string;
  color: string;
  detail: string;
}

const PROFILE_COLORS: Record<string, string> = {
  prepare: SERIES[0],
  library_wait: SERIES[3],
  call: SERIES[2],
  check: SERIES[4],
  validation: SERIES[6],
  inputs: SERIES[6],
  outputs: SERIES[6],
};

export function fromLogs(summary: Summary, first: number, last: number): Bars {
  const lanes = ["tick", ...summary.schedule];
  const bars: Bar[] = [];
  for (const t of summary.ticks) {
    if (t.tick < first || t.tick > last) continue;
    if (t.duration_ns !== null && t.rel_end_ns !== null) {
      const end = t.rel_end_ns / 1e3;
      bars.push({ lane: 0, start: end - t.duration_ns / 1e3, end, depth: 0, name: `tick ${t.tick}`, color: OTHER, detail: fmtNs(t.duration_ns) });
    }
    for (const inv of t.invocations) {
      const end = inv.rel_end_ns / 1e3;
      bars.push({
        lane: lanes.indexOf(inv.step),
        start: end - inv.duration_ns / 1e3,
        end,
        depth: 0,
        name: `${inv.step} · tick ${t.tick}`,
        color: stepColor(inv.step, summary.schedule),
        detail: fmtNs(inv.duration_ns),
      });
    }
  }
  return { lanes, bars, origin: bars.length ? Math.min(...bars.map((b) => b.start)) : 0 };
}

/** The profile's spans over ticks `first`..`last`, clipped to that window (a run-wide span
 * would otherwise stretch the axis). */
export function fromProfile(profile: TimingProfile, schedule: string[], first: number, last: number): Bars {
  const ticks = profile.spans.filter((s) => s.name === "tick" && Number(s.args.tick) >= first && Number(s.args.tick) <= last);
  if (ticks.length === 0) return { lanes: [], bars: [], origin: 0 };
  const lo = Math.min(...ticks.map((s) => s.ts_us));
  const hi = Math.max(...ticks.map((s) => s.ts_us + s.dur_us));
  const tracks = [...profile.tracks].sort((a, b) => a.sort_index - b.sort_index);
  const laneOf = new Map(tracks.map((t, i) => [`${t.pid}:${t.tid}`, i]));
  // A module process's track is named `praenora:<step>`; its spans carry no `step` argument.
  const laneStep = tracks.map((t) => {
    const step = t.name.startsWith("praenora:") ? t.name.slice("praenora:".length) : null;
    return step !== null && schedule.includes(step) ? step : null;
  });
  const spans = profile.spans
    .filter((s) => s.ts_us + s.dur_us > lo && s.ts_us < hi && laneOf.has(`${s.pid}:${s.tid}`))
    .sort((a, b) => a.ts_us - b.ts_us || b.dur_us - a.dur_us);
  const open = new Map<number, number[]>();
  const bars: Bar[] = [];
  for (const s of spans) {
    const lane = laneOf.get(`${s.pid}:${s.tid}`)!;
    const stack = (open.get(lane) ?? []).filter((end) => end > s.ts_us);
    const depth = stack.length;
    stack.push(s.ts_us + s.dur_us);
    open.set(lane, stack);
    const step = typeof s.args.step === "string" ? s.args.step : laneStep[lane];
    const color =
      s.name === "tick" ? OTHER : PROFILE_COLORS[s.name] ?? (step ? stepColor(step, schedule) : s.cat === "service" ? SERIES[7] : SERIES[5]);
    bars.push({
      lane,
      start: Math.max(s.ts_us, lo),
      end: Math.min(s.ts_us + s.dur_us, hi),
      depth,
      name: s.name,
      color,
      detail: `${fmtNs(Math.round(s.dur_us * 1e3))} ${Object.entries(s.args).map(([k, v]) => `${k}=${v}`).join(" ")}`,
    });
  }
  return { lanes: tracks.map((t) => t.name || `${t.pid}:${t.tid}`), bars, origin: lo };
}

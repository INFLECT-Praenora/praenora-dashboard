// Replay positions: one per invocation, in tick then schedule order. A tick without invocations (of
// a run known by its recorded outputs only) is one position, at no step.
import type { Summary } from "../api/types";

export interface Position {
  tick: number;
  step: string | null;
}

const cache = new WeakMap<Summary, Position[]>();

export function positions(summary: Summary): Position[] {
  let list = cache.get(summary);
  if (!list) {
    list = summary.ticks.flatMap((t): Position[] =>
      t.invocations.length > 0 ? t.invocations.map((i) => ({ tick: t.tick, step: i.step })) : [{ tick: t.tick, step: null }],
    );
    cache.set(summary, list);
  }
  return list;
}

export function clampPos(summary: Summary, pos: number): number {
  const n = positions(summary).length;
  return n === 0 ? 0 : Math.max(0, Math.min(n - 1, pos));
}

export function activeAt(summary: Summary, pos: number): Position | null {
  const list = positions(summary);
  return list.length === 0 ? null : list[clampPos(summary, pos)];
}

export function posOfTick(summary: Summary, tick: number): number {
  const list = positions(summary);
  const index = list.findIndex((p) => p.tick >= tick);
  return index < 0 ? Math.max(0, list.length - 1) : index;
}

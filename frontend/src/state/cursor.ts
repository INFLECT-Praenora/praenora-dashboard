// Replay positions: one per invocation, in tick then schedule order.
import type { Summary } from "../api/types";

export interface Position {
  tick: number;
  step: string;
}

const cache = new WeakMap<Summary, Position[]>();

export function positions(summary: Summary): Position[] {
  let list = cache.get(summary);
  if (!list) {
    list = summary.ticks.flatMap((t) => t.invocations.map((i) => ({ tick: t.tick, step: i.step })));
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

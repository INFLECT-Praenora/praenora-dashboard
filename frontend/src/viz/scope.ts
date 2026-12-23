// Which ticks of a stream a layer shows. The cursor is the replay (or live) cursor.

export type Scope =
  | { kind: "cursor" }
  | { kind: "upto" }
  | { kind: "last"; n: number }
  | { kind: "ticks"; expr: string }
  | { kind: "all" };

/** Reads `0, 5, 10-20, 0-100:10` (a tick, a range, a range by steps); throws on anything else. */
export function parseTicks(expr: string): (tick: number) => boolean {
  const parts = expr.split(",").map((part) => {
    const match = /^\s*(\d+)(?:\s*-\s*(\d+)(?:\s*:\s*(\d+))?)?\s*$/.exec(part);
    const [from, to, step] = match ? [Number(match[1]), Number(match[2] ?? match[1]), Number(match[3] ?? 1)] : [];
    if (from === undefined || to === undefined || !step) throw new Error(`cannot read the ticks "${part.trim()}"`);
    return { from, to, step };
  });
  return (tick) => parts.some((p) => tick >= p.from && tick <= p.to && (tick - p.from) % p.step === 0);
}

/** Why the ticks of a scope cannot be read, if so. */
export function unreadable(scope: Scope): string | undefined {
  if (scope.kind !== "ticks") return undefined;
  try {
    parseTicks(scope.expr);
  } catch (e) {
    return (e as Error).message;
  }
}

/** The positions, in a stream's ascending `ticks`, of the messages in scope. Those without a tick come before all. */
export function selectTicks(ticks: Array<number | null>, scope: Scope, cursor: number | null): number[] {
  const every = ticks.map((_, i) => i);
  const before = cursor === null ? every : every.filter((i) => (ticks[i] ?? -1) <= cursor);
  switch (scope.kind) {
    case "cursor":
      return before.slice(-1);
    case "upto":
      return before;
    case "last":
      return before.slice(-Math.max(1, scope.n));
    case "ticks":
      try {
        const match = parseTicks(scope.expr);
        return every.filter((i) => ticks[i] !== null && match(ticks[i]));
      } catch {
        return [];
      }
    case "all":
      return every;
  }
}

export function scopeLabel(scope: Scope): string {
  switch (scope.kind) {
    case "cursor":
      return "at cursor";
    case "upto":
      return "up to cursor";
    case "last":
      return `last ${scope.n} messages`;
    case "ticks":
      return `ticks ${scope.expr}`;
    case "all":
      return "all ticks";
  }
}

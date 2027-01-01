// Tables computed from others: intervals of an ensemble, predictions against observations, pairs of
// parameters. They go by the columns' roles, so they serve any message type that has them.
//
// They are diagnostics to look at. Predictions are interpolated linearly to the observations' times
// and never extrapolated; an observation is a "fit" if it was available when the prediction was
// issued (its tick is not later), else a "forecast"; an ensemble's members are its candidates'
// draws. Quantiles are taken at rank p (n + 1) and an observation's rank among n members is
// (rank + u) / (n + 1), u uniform: with these, a perfect ensemble of any size covers what it says,
// at the levels up to (n - 1) / (n + 1) that its members can bound; others are not given. What
// limits a statistic is said in its notes.
import { columnWith, makeTable, onceFor, type Cell, type DataRow, type Table } from "./table";
import type { Derivation } from "./doc";
import type { ColumnSpec, Role } from "./types/spec";

export interface CompareOptions {
  /** The kind of prediction (`prediction_kind`) compared; a suitable one by default. */
  kind?: string;
  /** All candidates in one ensemble (the default), or one ensemble each. */
  pool?: boolean;
  /** `either`: the forecasts or, when there are none, the fits. */
  phase?: "all" | "fit" | "forecast" | "either";
  /** Only the latest forecast of each observation. */
  latest?: boolean;
  /** Only observations of ticks up to this one. */
  known?: number | null;
  /** The central intervals drawn, in percent. */
  levels?: number[];
}

export interface Derived {
  table: Table;
  notes: string[];
}

/** Interval levels, in percent, of ensembles given as members. */
export const LEVELS = [50, 90];
/** How many parameters are paired unless told otherwise. */
export const PAIRED = 4;
const NOMINAL = [10, 20, 30, 40, 50, 60, 70, 80, 90];
const BINS = 10;
/** The fewest members whose ranks say anything. */
const MIN_MEMBERS = 3;
const NOISE_FREE = new Set(["state", "latent_mean"]);
const QUANTILE = "quantile";

const COLUMNS: Record<string, ColumnSpec> = {
  series: { role: "series" },
  variable: { role: "variable" },
  candidate: { role: "candidate" },
  kind: { role: "kind" },
  issued_at: { role: "issued", label: "issue time" },
  lead_time: { label: "lead time", unitRole: "timeUnit" },
  phase: { label: "forecast or fit" },
  residual: { label: "observed − predicted", unitRole: "unit" },
  error: { label: "observed − ensemble mean", unitRole: "unit" },
  ...Object.fromEntries(["lower", "upper", "median", "mean", "observed", "predicted"].map((name) => [name, { unitRole: "unit" as const }])),
};

/** The predictions of one series and variable by one member (or at one quantile), of one issue. */
interface Trajectory {
  tick: number;
  issued: number | null;
  series: Cell;
  variable: Cell;
  kind: string;
  candidate: Cell;
  draw: Cell;
  quantile: number | null;
  unit: Cell;
  timeUnit: Cell;
  times: number[];
  values: number[];
}

interface Observation {
  tick: number;
  time: number;
  value: number;
  /** Tells it from every other observation. */
  key: string;
  unit: Cell;
  timeUnit: Cell;
}

/** Observations by series and variable, in time order. */
type ObservationIndex = Map<string, { series: Cell; variable: Cell; times: number[]; items: Observation[] }>;

/** The members, or the quantiles, of one issue's forecast of a series and variable. */
interface Group {
  first: Trajectory;
  parts: Trajectory[];
}

const key = (...parts: Cell[]) => JSON.stringify(parts);
const numeric = (value: Cell | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const plural = (n: number, noun: string) => (n === 1 || noun === "series" ? `${n} ${noun}` : `${n} ${noun}s`);

/** `3 draws`, or `3 to 5 draws`. */
function range(counts: number[], noun: string): string {
  const [low, high] = counts.reduce(([a, b], n) => [Math.min(a, n), Math.max(b, n)], [Infinity, 0]);
  return low === high ? plural(low, noun) : `${low} to ${plural(high, noun)}`;
}

function reader(table: Table) {
  const names = new Map<Role, string | undefined>();
  return (row: DataRow, role: Role): Cell => {
    if (!names.has(role)) names.set(role, columnWith(table, role));
    const name = names.get(role);
    return name === undefined ? null : (row[name] ?? null);
  };
}

/** The kinds of prediction a table holds that can be compared with observations. */
export function kindsOf(table: Table): string[] {
  return onceFor(table, "kinds", () => {
    const get = reader(table);
    const kinds = new Set(table.rows.map((row) => String(get(row, "kind") ?? "prediction")));
    kinds.delete("residual");
    return [...kinds];
  });
}

/** The kind of prediction that a computed table is made of unless one is chosen. */
export function usualKind(table: Table, derive: Derivation): string | undefined {
  return pickKind(table, undefined, derive === "residuals" ? AS_MEMBERS : [QUANTILE, ...AS_MEMBERS]);
}

/** Which predictions a computed table compares unless `options.phase` says: for calibration, only forecasts count. */
export const usualPhase = (derive: Derivation) => (derive === "residuals" ? "all" : "forecast");

function pickKind(table: Table, wanted: string | undefined, order: string[]): string | undefined {
  const kinds = kindsOf(table);
  if (wanted && kinds.includes(wanted)) return wanted;
  return order.find((k) => kinds.includes(k)) ?? kinds.find((k) => k !== QUANTILE) ?? kinds[0];
}

const AS_MEMBERS = ["observation", "latent_mean", "state"];

/** Says that the kind chosen is not there, as in another run, and what stands for it. */
const missed = (wanted: string | undefined, used: string | undefined): string[] =>
  wanted === undefined || used === undefined || wanted === used ? [] : [`There are no predictions of kind ${wanted}: uses ${used}.`];

function trajectories(table: Table, kind: string | undefined): Trajectory[] {
  const get = reader(table);
  const found = new Map<string, { trajectory: Trajectory; points: Array<[number, number]> }>();
  const seen = new Map<string, number>();
  for (const row of table.rows) {
    const [time, value] = [get(row, "time"), get(row, "value")];
    const rowKind = String(get(row, "kind") ?? "prediction");
    if (rowKind !== kind || !numeric(time) || !numeric(value)) continue;
    const tick = numeric(row.tick) ? row.tick : 0;
    const [series, variable, candidate, draw, q, unit, timeUnit] = (
      ["series", "variable", "candidate", "draw", "quantile", "unit", "timeUnit"] as const
    ).map((r) => get(row, r));
    const line = key(tick, series, variable, candidate, draw, q, unit, timeUnit);
    // Further values at a time are other members: a message need not number its draws.
    const nth = seen.get(`${line}@${time}`) ?? 0;
    seen.set(`${line}@${time}`, nth + 1);
    const id = `${line}#${nth}`;
    let entry = found.get(id);
    if (!entry) {
      const issued = get(row, "issued");
      const trajectory = {
        tick, series, variable, candidate, draw, unit, timeUnit, kind: rowKind,
        issued: numeric(issued) ? issued : null,
        quantile: numeric(q) ? q : null,
        times: [], values: [],
      };
      found.set(id, (entry = { trajectory, points: [] }));
    }
    entry.points.push([time, value]);
  }
  return [...found.values()].map(({ trajectory, points }) => {
    points.sort((a, b) => a[0] - b[0]);
    return { ...trajectory, times: points.map((p) => p[0]), values: points.map((p) => p[1]) };
  });
}

/** The first position whose time is at least `t`. */
function lowerBound(times: number[], t: number): number {
  let [low, high] = [0, times.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle] < t) low = middle + 1;
    else high = middle;
  }
  return low;
}

function valueAt({ times, values }: Trajectory, t: number): number | null {
  const i = lowerBound(times, t);
  if (i === times.length) return null;
  if (times[i] === t) return values[i];
  if (i === 0) return null;
  return values[i - 1] + ((values[i] - values[i - 1]) * (t - times[i - 1])) / (times[i] - times[i - 1]);
}

/** The usable observations; one that later ticks repeat is known from its first tick on. */
function usable(table: Table, known: number | null | undefined, notes: string[]): ObservationIndex {
  const get = reader(table);
  // An observation's rows: all those of a tick are replicates of each other.
  const given = new Map<string, { group: string; series: Cell; variable: Cell; first: number; last: number; rows: Observation[]; before: string }>();
  const [missing, censored, revised] = [new Set<string>(), new Set<string>(), new Set<string>()];
  let weighted = false;
  const values = (rows: Observation[]) => JSON.stringify(rows.map((o) => o.value));
  const order = table.rows.map((row, i) => [numeric(row.tick) ? row.tick : 0, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [tick, i] of order) {
    const row = table.rows[i];
    const [time, value, censoring] = [get(row, "time"), get(row, "value"), get(row, "censoring")];
    if (!numeric(time) || (known !== null && known !== undefined && tick > known)) continue;
    const [series, variable] = [get(row, "series"), get(row, "variable")];
    const group = key(series, variable);
    const named = get(row, "observation");
    const id = key(group, time, named ?? value, named !== null);
    if (censoring !== null && censoring !== "none") {
      censored.add(id);
      continue;
    }
    if (get(row, "missing") === true || !numeric(value)) {
      missing.add(id);
      continue;
    }
    weighted ||= numeric(row.weight) && row.weight !== 1;
    const observation = { tick, time, value, key: `${id}#${i}`, unit: get(row, "unit"), timeUnit: get(row, "timeUnit") };
    const entry = given.get(id);
    if (!entry) given.set(id, { group, series, variable, first: tick, last: tick, rows: [observation], before: "" });
    else if (entry.last === tick) entry.rows.push(observation);
    else {
      if (entry.before && entry.before !== values(entry.rows)) revised.add(id);
      Object.assign(entry, { last: tick, before: values(entry.rows), rows: [observation] });
    }
  }
  const groups: ObservationIndex = new Map();
  for (const [id, { group, series, variable, first, rows, before }] of given) {
    if (before && before !== values(rows)) revised.add(id);
    if (!groups.has(group)) groups.set(group, { series, variable, times: [], items: [] });
    groups.get(group)!.items.push(...rows.map((o) => ({ ...o, tick: first })));
  }
  for (const group of groups.values()) {
    group.items.sort((a, b) => a.time - b.time);
    group.times = group.items.map((o) => o.time);
  }
  const never = (ids: Set<string>) => [...ids].filter((id) => !given.has(id)).length;
  if (never(missing) + never(censored) > 0) notes.push(`${never(missing)} missing and ${never(censored)} censored observations are left out.`);
  if (revised.size > 0) {
    notes.push(`${plural(revised.size, "observation")} ${revised.size === 1 ? "was" : "were"} given again with another value: the latest is used.`);
  }
  if (weighted) notes.push("The observations' weights are not used: each counts the same.");
  return groups;
}

function identity(t: Trajectory): DataRow {
  return {
    tick: t.tick,
    issued_at: t.issued,
    series: t.series,
    variable: t.variable,
    kind: t.kind,
    ...(t.unit === null ? {} : { unit: t.unit }),
    ...(t.timeUnit === null ? {} : { time_unit: t.timeUnit }),
    ...(t.candidate === null ? {} : { candidate: t.candidate }),
  };
}

function withColumns(columns: Record<string, ColumnSpec>): Record<string, ColumnSpec> {
  const known = Object.entries(columns).map(([name, spec]) => [name, { ...COLUMNS[name], ...spec }]);
  return { ...COLUMNS, ...Object.fromEntries(known) };
}

function derived(name: string, label: string, rows: DataRow[], notes: string[], columns: Record<string, ColumnSpec> = {}): Derived {
  return { table: makeTable(name, rows, { label, columns: withColumns(columns) }), notes };
}

/** Pairs trajectories with the observations of their series and variable, and says what does not pair. */
class Pairing {
  readonly counts = { fit: 0, forecast: 0 };
  private readonly predicted = new Set<string>();
  private readonly refused = new Set<string>();
  private matched = false;
  private readonly noTimeUnit = { predictions: false, observations: false };
  private timeUnit: Cell = null;

  constructor(private readonly observations: ObservationIndex) {}

  /** Calls `visit` for each observation in the trajectory's time range, with what it was at the time of issue. */
  each(t: Trajectory, visit: (o: Observation, phase: "fit" | "forecast") => boolean): void {
    this.predicted.add(named(t));
    const list = this.observations.get(key(t.series, t.variable));
    if (!list) return;
    this.matched = true;
    const last = t.times[t.times.length - 1];
    for (let i = lowerBound(list.times, t.times[0]); i < list.times.length && list.times[i] <= last; i++) {
      const o = list.items[i];
      if (this.differs(t, o)) continue;
      const phase = o.tick <= t.tick ? "fit" : "forecast";
      if (visit(o, phase)) this.counts[phase] += 1;
    }
  }

  private differs(t: Trajectory, o: Observation): boolean {
    const refuse = (what: string, predicted: Cell, observed: Cell) =>
      this.refused.add(`the ${what} of ${t.variable ?? "the prediction"} is predicted in ${predicted}, observed in ${observed}`);
    if (t.timeUnit !== o.timeUnit) {
      if (t.timeUnit !== null && o.timeUnit !== null) return !!refuse("time", t.timeUnit, o.timeUnit);
      this.noTimeUnit[t.timeUnit === null ? "predictions" : "observations"] = true;
      this.timeUnit = t.timeUnit ?? o.timeUnit;
    }
    return t.unit !== null && o.unit !== null && t.unit !== o.unit && !!refuse("value", t.unit, o.unit);
  }

  /** The phase whose comparisons are shown. */
  chosen(wanted: NonNullable<CompareOptions["phase"]>): "all" | "fit" | "forecast" {
    if (wanted !== "either") return wanted;
    return this.counts.forecast > 0 ? "forecast" : "fit";
  }

  note(wanted: NonNullable<CompareOptions["phase"]>, notes: string[]): void {
    for (const reason of this.refused) notes.push(`Not compared: ${reason}.`);
    for (const [side, other] of [["predictions", "observations"], ["observations", "predictions"]] as const) {
      if (this.noTimeUnit[side]) notes.push(`The ${side} name no unit of time: it is taken to be that of the ${other}, ${this.timeUnit}.`);
    }
    const { fit, forecast } = this.counts;
    const total = fit + forecast;
    if (total === 0 && this.predicted.size > 0 && this.refused.size === 0) {
      const few = (names: string[]) => names.slice(0, 3).join(", ") + (names.length > 3 ? ", …" : "");
      const observed = [...this.observations.values()].map(named);
      if (this.matched) notes.push("No observation lies within the time range of a prediction.");
      else if (observed.length === 0) notes.push("There are no observations to compare with.");
      else notes.push(`Nothing observed was predicted: predicted are ${few([...this.predicted])}; observed are ${few(observed)}.`);
    } else if (wanted === "forecast" && forecast === 0 && total > 0) {
      notes.push(`No forecast can be checked: all ${total} comparisons are fits (the observation was there when the prediction was issued).`);
    } else if (wanted === "fit" && fit === 0 && total > 0) notes.push(`All ${total} comparisons are forecasts; there are no fits.`);
    else if (wanted === "either" && forecast === 0 && total > 0) {
      notes.push("There are no forecasts to check: shows fits (the observations were there when the predictions were issued).");
    }
  }
}

const named = ({ series, variable }: { series: Cell; variable: Cell }) => [series, variable].filter((name) => name !== null).join(" ") || "unnamed";

/** One row per trajectory and observation. */
export function residuals(predictions: Table, observations: Table, options: CompareOptions = {}): Derived {
  const notes: string[] = [];
  const found: DataRow[] = [];
  const wanted = options.phase ?? usualPhase("residuals");
  const kind = pickKind(predictions, options.kind, AS_MEMBERS);
  const pairing = new Pairing(usable(observations, options.known, notes));
  const compared = new Map<Cell, Set<string>>();
  for (const t of trajectories(predictions, kind)) {
    if (kind === QUANTILE && t.quantile !== 0.5) continue; // the median stands for the forecast
    pairing.each(t, (o, is) => {
      const at = valueAt(t, o.time);
      if (at === null) return false;
      if (wanted !== "all" && wanted !== "either" && wanted !== is) return true;
      if (t.candidate !== null) {
        if (!compared.has(t.candidate)) compared.set(t.candidate, new Set());
        compared.get(t.candidate)!.add(o.key);
      }
      found.push({
        ...identity(t),
        ...(t.draw === null ? {} : { draw: t.draw }),
        time: o.time,
        lead_time: t.issued === null ? null : o.time - t.issued,
        observed: o.value,
        predicted: at,
        residual: o.value - at,
        phase: is,
      });
      return true;
    });
  }
  const phase = pairing.chosen(wanted);
  const rows = phase === "all" ? found : found.filter((row) => row.phase === phase);
  notes.push(...missed(options.kind, kind));
  if (kind) notes.push(`Compares predictions of kind ${kind}.`);
  pairing.note(wanted, notes);
  const counts = [...compared.values()].map((keys) => keys.size);
  if (new Set(counts).size > 1) notes.push(`Candidates are compared with ${range(counts, "observation")} each: not all with the same.`);
  return derived("residuals", "predictions − each against observations", rows, notes);
}

function groupsOf(predictions: Table, options: CompareOptions, notes: string[]): { kind?: string; groups: Group[] } {
  const kind = pickKind(predictions, options.kind, [QUANTILE, ...AS_MEMBERS]);
  // Quantiles of several candidates cannot be pooled.
  const pooled = options.pool !== false && kind !== QUANTILE;
  const found = new Map<string, Group & { candidates: Set<Cell> }>();
  for (const t of trajectories(predictions, kind)) {
    const id = key(t.tick, t.series, t.variable, t.unit, t.timeUnit, pooled ? null : t.candidate);
    let group = found.get(id);
    if (!group) found.set(id, (group = { first: pooled ? { ...t, candidate: null } : t, parts: [], candidates: new Set() }));
    group.parts.push(t);
    if (t.candidate !== null) group.candidates.add(t.candidate);
  }
  const groups = [...found.values()];
  notes.push(...missed(options.kind, kind));
  if (kind === QUANTILE) notes.push("From the quantiles the module gave.");
  else if (kind && groups.length > 0) {
    const members = range(groups.map((g) => g.parts.length), "draw");
    const candidates = range(groups.map((g) => g.candidates.size), "candidate");
    const across = groups.every((g) => g.candidates.size === 0) ? members
      : !pooled ? `${members} of each candidate,`
      : groups.every((g) => g.candidates.size === g.parts.length) ? candidates
      : `${members} of ${candidates}`;
    notes.push(`Taken across ${across} of kind ${kind}.`);
  }
  return { kind, groups };
}

/** The quantile at rank p (n + 1) of ascending values; null when that takes more of them. */
function quantileAt(sorted: number[], p: number): number | null {
  const rank = p * (sorted.length + 1);
  const nearest = Math.round(rank);
  const exact = Math.abs(rank - nearest) < 1e-9 ? nearest : rank;
  if (exact < 1 || exact > sorted.length) return null;
  const low = Math.floor(exact);
  return low === exact ? sorted[low - 1] : sorted[low - 1] + (exact - low) * (sorted[low] - sorted[low - 1]);
}

const ascending = (values: number[]) => values.sort((a, b) => a - b);
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Pairs of given quantiles that make central intervals: [level in percent, lower, upper]. */
function centralPairs(quantiles: number[]): Array<[number, number, number]> {
  return quantiles.flatMap((low) => {
    const high = quantiles.find((q) => Math.abs(q - (1 - low)) < 1e-9);
    return low < 0.5 && high !== undefined ? [[Math.round((1 - 2 * low) * 1e6) / 1e4, low, high] as [number, number, number]] : [];
  });
}

function eachTime(group: Group, visit: (time: number, at: Array<{ quantile: number | null; value: number }>) => void): void {
  const byTime = new Map<number, Array<{ quantile: number | null; value: number }>>();
  for (const t of group.parts) {
    t.times.forEach((time, i) => {
      if (!byTime.has(time)) byTime.set(time, []);
      byTime.get(time)!.push({ quantile: t.quantile, value: t.values[i] });
    });
  }
  for (const time of ascending([...byTime.keys()])) visit(time, byTime.get(time)!);
}

/** The article of a level: an 80% interval. */
const article = (level: number) => (/^(8|11(\.|$)|18(\.|$))/.test(String(level)) ? "An" : "A");

/** The least members that a central interval of this level takes. */
const takes = (level: number) => Math.ceil((100 + level) / (100 - level) - 1e-9);

/** The levels offered for the intervals of an ensemble. */
const OFFERED = [50, 80, 90, 95, 99];
const byNumber = (values: Iterable<number>) => ascending([...new Set(values)]);

export interface LevelChoice {
  level: number;
  /** It is asked for. */
  on: boolean;
  /** Why no forecast can have it. */
  lacks?: string;
}

/** What there is to choose of an ensemble: its most members, or the levels of the quantiles given. */
const ensembleIn = (predictions: Table, wanted: string | undefined, pool: boolean) =>
  onceFor(predictions, JSON.stringify(["ensemble", wanted, pool]), () => {
    const { kind, groups } = groupsOf(predictions, { kind: wanted, pool }, []);
    return {
      members: groups.reduce((most, g) => Math.max(most, g.parts.length), 0),
      ofCandidates: groups.some((g) => g.first.candidate !== null),
      given: kind === QUANTILE ? byNumber(groups.flatMap((g) => centralPairs(g.parts.flatMap((t) => t.quantile ?? [])).map(([level]) => level))) : undefined,
    };
  });

/**
 * The central intervals that predictions can have, and those that these options ask for. When it
 * is known how many `members` the forecasts drawn have, by those.
 */
export function levelsOf(predictions: Table, options: CompareOptions = {}, members?: number): LevelChoice[] {
  const { given, members: most } = ensembleIn(predictions, options.kind, options.pool !== false);
  if (given) return given.map((level) => ({ level, on: options.levels?.includes(level) ?? true }));
  const [wanted, there] = [options.levels ?? LEVELS, members ?? most];
  return byNumber([...OFFERED, ...wanted]).map((level) => ({
    level,
    on: wanted.includes(level),
    ...(takes(level) > there ? { lacks: `takes ${takes(level)} members, there are ${there}` } : {}),
  }));
}

/** Whether each candidate can have an ensemble of its own, and if not, why; undefined where there is no such question. */
export function candidatesApart(predictions: Table, options: CompareOptions = {}): { lacks?: string } | undefined {
  const { given, ofCandidates, members } = ensembleIn(predictions, options.kind, false);
  if (given || !ofCandidates) return undefined;
  return members >= takes(50) ? {} : { lacks: `each candidate has ${plural(members, "draw")}, an ensemble takes ${takes(50)}` };
}

/** Central intervals of the ensemble at each time of its forecast, a row per level. */
export function intervals(predictions: Table, options: CompareOptions = {}): Derived {
  const notes: string[] = [];
  const rows: DataRow[] = [];
  const { kind, groups } = groupsOf(predictions, options, notes);
  /** By level, the forecasts with too few members, the most that one of them has, and whether another time has enough. */
  const short = new Map<number, { forecasts: number; members: number; elsewhere: boolean }>();
  let apart = false;
  const given = new Set<number>();
  for (const group of groups) {
    const few = new Map<number, { members: number; times: number }>();
    let times = 0;
    apart ||= kind !== QUANTILE && group.parts.some((t) => t.times.length !== group.parts[0].times.length || t.times[0] !== group.parts[0].times[0]);
    eachTime(group, (time, at) => {
      const row = { ...identity(group.first), time };
      times += 1;
      if (kind === QUANTILE) {
        const value = new Map(at.map((a) => [a.quantile, a.value]));
        for (const [level, low, high] of centralPairs([...value.keys()].filter(numeric))) {
          given.add(level);
          if (options.levels?.includes(level) ?? true) rows.push({ ...row, level, lower: value.get(low)!, upper: value.get(high)! });
        }
        return;
      }
      const values = ascending(at.map((a) => a.value));
      for (const level of options.levels ?? LEVELS) {
        const lower = quantileAt(values, (100 - level) / 200);
        const upper = quantileAt(values, (100 + level) / 200);
        if (lower === null || upper === null) few.set(level, { members: Math.max(few.get(level)?.members ?? 0, values.length), times: (few.get(level)?.times ?? 0) + 1 });
        else rows.push({ ...row, level, lower, upper, members: values.length });
      }
    });
    for (const [level, { members, times: without }] of few) {
      const known = short.get(level) ?? { forecasts: 0, members: 0, elsewhere: false };
      short.set(level, { forecasts: known.forecasts + 1, members: Math.max(known.members, members), elsewhere: known.elsewhere || without < times });
    }
  }
  for (const [level, { forecasts, members, elsewhere }] of short) {
    const where = elsewhere ? " at times that have fewer" : forecasts === groups.length ? `, there are ${members}` : ` for ${forecasts} of ${groups.length} forecasts, which have fewer`;
    notes.push(`${article(level)} ${level}% interval takes ${takes(level)} members: it is not drawn${where}.`);
  }
  if (kind === QUANTILE && groups.length > 0) {
    for (const level of options.levels ?? []) if (!given.has(level)) notes.push(`The module gave no quantiles for ${article(level).toLowerCase()} ${level}% interval.`);
  }
  if (apart) notes.push("In some forecasts, not all members are predicted at the same times: an interval holds those predicted at its time.");
  if (kind && NOISE_FREE.has(kind)) notes.push(noiseFree(kind));
  return derived("intervals", "intervals of the ensemble", rows, notes, { lower: { label: "value" } });
}

/** The ensemble's median and mean at each time of its forecast. */
export function center(predictions: Table, options: CompareOptions = {}): Derived {
  const rows: DataRow[] = [];
  const { kind, groups } = groupsOf(predictions, options, []);
  for (const group of groups) {
    eachTime(group, (time, at) => {
      const row = { ...identity(group.first), time };
      if (kind === QUANTILE) {
        const median = at.find((a) => a.quantile === 0.5);
        if (median) rows.push({ ...row, median: median.value });
        return;
      }
      const values = ascending(at.map((a) => a.value));
      rows.push({ ...row, median: quantileAt(values, 0.5)!, mean: mean(values), members: values.length });
    });
  }
  return derived("center", "median of the ensemble", rows, missed(options.kind, kind));
}

const noiseFree = (kind: string) =>
  `Predictions of kind ${kind} hold no observation noise: against observations, even a perfect model looks overconfident.`;

/** A number in (0, 1) that depends on the text only. */
function uniform(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (((h ^ (h >>> 16)) >>> 0) + 0.5) / 4294967296;
}

/** A forecast of an observation. */
interface Check {
  row: DataRow;
  observation: string;
  /** Whether a central interval of this level, in percent, can be told from its members or quantiles. */
  resolves: (level: number) => boolean;
  /** It lies between the times of all draws. */
  between: boolean;
}

interface Checked {
  checks: Check[];
  notes: string[];
  /** The quantiles given, when the forecasts are quantiles. */
  quantiles: number[] | null;
  /** What the comparisons are, in words. */
  noun: string;
}

/** Where a value lies among quantiles in ascending order of their levels: between the levels on both sides of it. */
function rankAmong(levels: Array<{ quantile: number; value: number }>, value: number, u: number): number {
  const below = levels.findLast((a) => a.value < value)?.quantile ?? 0;
  const equal = levels.findLast((a) => a.value === value)?.quantile;
  const above = equal ?? levels.find((a) => a.value > value)?.quantile ?? 1;
  return below + u * (above - below);
}

function check(predictions: Table, observations: Table, options: CompareOptions): Checked {
  const notes: string[] = [];
  const { kind, groups } = groupsOf(predictions, options, notes);
  const pairing = new Pairing(usable(observations, options.known, notes));
  const wanted = options.phase ?? usualPhase("ensemble");
  const given = new Set<number>();
  let found: Check[] = [];
  for (const { first, parts } of groups) {
    const [from, to] = parts.reduce(([a, b], t) => [Math.min(a, t.times[0]), Math.max(b, t.times[t.times.length - 1])], [Infinity, -Infinity]);
    pairing.each({ ...first, times: [from, to] }, (o, is) => {
      const at = parts.flatMap((t) => {
        const value = valueAt(t, o.time);
        return value === null ? [] : [{ quantile: t.quantile, value, exact: t.times[lowerBound(t.times, o.time)] === o.time }];
      });
      if (at.length === 0) return false;
      if (wanted !== "all" && wanted !== "either" && wanted !== is) return true;
      const u = uniform(key(o.key, first.tick, first.candidate));
      const row: DataRow = {
        ...identity(first),
        time: o.time,
        lead_time: first.issued === null ? null : o.time - first.issued,
        observed: o.value,
        phase: is,
      };
      let resolves: Check["resolves"];
      let between = false;
      if (kind === QUANTILE) {
        const levels = at.filter((a): a is typeof a & { quantile: number } => a.quantile !== null).sort((a, b) => a.quantile - b.quantile);
        levels.forEach((a) => given.add(a.quantile));
        const median = levels.find((a) => a.quantile === 0.5)?.value ?? null;
        Object.assign(row, { median, error: median === null ? null : o.value - median, pit: rankAmong(levels, o.value, u) });
        const pairs = new Set(centralPairs(levels.map((a) => a.quantile)).map(([level]) => level));
        resolves = (level) => pairs.has(level);
      } else {
        const values = ascending(at.map((a) => a.value));
        // Between two times, the noise of an interpolated draw is averaged: ranks take real draws.
        const ranked = kind === "observation" ? at.filter((a) => a.exact).map((a) => a.value) : values;
        between = ranked.length === 0;
        const less = ranked.filter((v) => v < o.value).length;
        const equal = ranked.filter((v) => v === o.value).length;
        const average = mean(values);
        Object.assign(row, {
          members: values.length,
          mean: average,
          median: quantileAt(values, 0.5),
          error: o.value - average,
          pit: ranked.length < MIN_MEMBERS ? null : (less + u * (equal + 1)) / (ranked.length + 1),
        });
        resolves = (level) => level <= (100 * (ranked.length - 1)) / (ranked.length + 1) + 1e-9;
      }
      found.push({ row, observation: o.key, resolves, between });
      return true;
    });
  }
  const phase = pairing.chosen(wanted);
  if (phase !== "all") found = found.filter((f) => f.row.phase === phase);
  pairing.note(wanted, notes);
  if (options.latest) {
    const id = (f: Check) => key(f.observation, f.row.candidate ?? null);
    const last = new Map<string, number>();
    for (const f of found) last.set(id(f), Math.max(last.get(id(f)) ?? -Infinity, Number(f.row.tick)));
    found = found.filter((f) => f.row.tick === last.get(id(f)));
  }
  if (kind && NOISE_FREE.has(kind) && found.length > 0) notes.push(noiseFree(kind));
  const noun = phase === "all" ? "prediction" : phase;
  return { checks: found, notes, quantiles: kind === QUANTILE ? ascending([...given]) : null, noun };
}

/** One row per issue and observation: the ensemble's mean, median and the observation's rank. */
export function ensemble(predictions: Table, observations: Table, options: CompareOptions = {}): Derived {
  const { checks, notes, quantiles } = check(predictions, observations, options);
  const error = { error: { label: quantiles ? "observed − median" : "observed − ensemble mean" } };
  return derived("ensemble", "predictions − ensemble against observations", checks.map((c) => c.row), notes, error);
}

interface Ranked {
  /** The variable, and the candidate when each has an ensemble of its own. */
  of: DataRow;
  ranks: Array<{ pit: number; resolves: Check["resolves"] }>;
}

/** The checked forecasts that have a rank, by variable; each observation counts once by default. */
function ranked(predictions: Table, observations: Table, options: CompareOptions) {
  const latest = options.latest ?? true;
  const checked = check(predictions, observations, { ...options, latest });
  const groups = new Map<string, Ranked>();
  const [seen, series, few, among] = [new Set<string>(), new Set<Cell>(), new Set<string>(), new Set<string>()];
  let count = 0;
  let apart = false;
  for (const { row, observation, resolves, between } of checked.checks) {
    if (!numeric(row.pit)) {
      (between ? among : few).add(observation);
      continue;
    }
    const candidate = row.candidate ?? null;
    apart ||= candidate !== null;
    const id = key(row.variable, candidate);
    if (!groups.has(id)) groups.set(id, { of: { variable: row.variable, ...(candidate === null ? {} : { candidate }) }, ranks: [] });
    groups.get(id)!.ranks.push({ pit: row.pit, resolves });
    seen.add(observation);
    series.add(row.series);
    count += 1;
  }
  const { notes, noun } = checked;
  if (among.size > 0) {
    const [lie, are] = among.size === 1 ? ["lies", "is"] : ["lie", "are"];
    notes.push(`${plural(among.size, "observation")} ${lie} between predicted times and ${are} not ranked: interpolated draws vary less than observations.`);
  }
  const left = [...few].filter((o) => !seen.has(o)).length;
  if (left > 0) notes.push(`${plural(left, "observation")} had fewer than ${MIN_MEMBERS} members to rank among, and ${left === 1 ? "is" : "are"} left out.`);
  if (count > 0) {
    const each = seen.size === 1 ? "" : "each ";
    const how = !latest ? `counted ${count} times: once for each ${noun}`
      : `${each}counted once${apart ? " for each candidate" : ""}, by its latest ${noun}`;
    if (noun !== "forecast") notes.push("Fits do not test calibration: the predictions were made with the observations at hand.");
    notes.push(`${plural(seen.size, "observation")}${series.size > 1 ? ` of ${plural(series.size, "series")}` : ""}, ${how}.`);
  }
  return { ...checked, groups: [...groups.values()] };
}

/** The histogram of the observations' ranks (PIT): flat, at 1, when the ensemble is calibrated. */
export function pit(predictions: Table, observations: Table, options: CompareOptions = {}): Derived {
  const { groups, notes, quantiles } = ranked(predictions, observations, options);
  const edges = quantiles ? [0, ...quantiles, 1] : Array.from({ length: BINS + 1 }, (_, i) => i / BINS);
  const rows = groups.flatMap(({ of, ranks }) =>
    edges.slice(1).map((to, i): DataRow => {
      const from = edges[i];
      const count = ranks.filter((r) => r.pit >= from && r.pit < to).length;
      return { ...of, from, to, density: count / ranks.length / (to - from), count, total: ranks.length };
    }),
  );
  const columns = { from: { label: "rank of the observation in the ensemble" }, density: { label: "relative frequency" } };
  return derived("pit", "calibration − ranks (PIT)", rows, notes, columns);
}

/** The share of observations within the central interval of each nominal level. */
export function coverage(predictions: Table, observations: Table, options: CompareOptions = {}): Derived {
  const { groups, notes, quantiles } = ranked(predictions, observations, options);
  const levels = ascending(quantiles ? centralPairs(quantiles).map(([level]) => level) : [...NOMINAL]);
  const drawn = new Set<number>();
  const rows = groups.flatMap(({ of, ranks }) =>
    levels.flatMap((level): DataRow[] => {
      const able = ranks.filter((r) => r.resolves(level));
      if (able.length === 0) return [];
      drawn.add(level);
      const inside = able.filter((r) => Math.abs(r.pit - 0.5) <= level / 200).length;
      return [{ ...of, level, covered: (100 * inside) / able.length, count: able.length }];
    }),
  );
  const beyond = groups.length > 0 && !quantiles ? levels.filter((level) => !drawn.has(level)) : [];
  if (beyond.length > 0) notes.push(`Intervals of ${beyond.join(", ")}% take more members than the forecasts have, and are left out.`);
  const columns = { level: { label: "nominal level (%)" }, covered: { label: "observations inside (%)" } };
  return derived("coverage", "calibration − coverage", rows, notes, columns);
}

/** Every pair of the most shared parameters, a row per candidate that has both. */
export function pairs(parameters: Table, limit = PAIRED): Derived {
  const get = reader(parameters);
  const name = columnWith(parameters, "parameter")!;
  const counts = new Map<string, number>();
  const sets = new Map<string, { row: DataRow; values: Map<string, number> }>();
  for (const row of parameters.rows) {
    const parameter = String(row[name]);
    counts.set(parameter, (counts.get(parameter) ?? 0) + 1);
    const id = key(row.tick, get(row, "candidate"));
    if (!sets.has(id)) sets.set(id, { row, values: new Map() });
    sets.get(id)!.values.set(parameter, Number(row.value));
  }
  const shared = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([parameter]) => parameter);
  const shown = shared.slice(0, limit);
  const rows: DataRow[] = [];
  const own = new Set([name, "value", columnWith(parameters, "candidate")]);
  const common = (row: DataRow) => Object.fromEntries(Object.entries(row).filter(([column]) => !own.has(column)));
  for (const { row, values } of sets.values()) {
    shown.forEach((parameter_x, i) => {
      for (const parameter_y of shown.slice(i + 1)) {
        const [x, y] = [values.get(parameter_x), values.get(parameter_y)];
        if (x === undefined || y === undefined) continue;
        rows.push({ ...common(row), candidate: get(row, "candidate"), parameter_x, parameter_y, x, y });
      }
    });
  }
  const notes = shared.length > shown.length ? [`Shows the ${shown.length} most shared of ${shared.length} parameters.`] : [];
  notes.push("Parameters of the same name in different models need not mean the same.");
  const scores = Object.fromEntries(parameters.columns.map(({ name: column, role, label, better }) => [column, { role, label, better }]));
  return derived("pairs", "parameter pairs", rows, notes, scores);
}

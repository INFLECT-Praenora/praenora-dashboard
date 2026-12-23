// What the dashboard knows about a message type. Descriptions are plain data (JSON would do), so
// that a later version can read them from elsewhere, such as a module's catalog entry.

/** What a column means. */
export type Role =
  | "time"
  | "value"
  | "series"
  | "variable"
  | "candidate"
  | "draw"
  | "kind"
  | "quantile"
  | "issued"
  | "timeUnit"
  | "unit"
  | "status"
  | "score"
  | "metric"
  | "parameter"
  | "basis"
  | "censoring"
  | "missing"
  | "lower"
  | "upper"
  | "observation"
  /** Where an observation is drawn: its value, or its limit when it is censored. */
  | "shown";

/** What a table's rows are, which decides the views offered for it. */
export type Holds =
  | "observations"
  | "predictions"
  | "estimates"
  | "candidates"
  | "parameters"
  | "scores"
  | "numbers";

export interface ColumnSpec {
  role?: Role;
  label?: string;
  /** For scores: which end is good. */
  better?: "lower" | "higher";
  /** What the schema says a missing field means. */
  default?: string | number | boolean;
  /** The role of the column with its unit, when its own role does not say it. */
  unitRole?: "unit" | "timeUnit";
}

export interface TableSpec {
  name: string;
  /** The record array its rows come from. */
  path: string;
  label?: string;
  holds: Holds;
  columns?: Record<string, ColumnSpec>;
  /** Fields left out, by prefix. */
  drop?: string[];
  /** One row per field below `prefix`: its name in the column `name`, its number in `value`. */
  unpivot?: { prefix: string; name: string };
  /** Adds the column `shown`: the value or, for censored rows, their limit (an interval's middle). */
  censored?: { value: string; by: string; lower: string; upper: string };
  /** Fields of another record array of the message, matched on a field both have; as `member.*`. */
  join?: { path: string; on: string };
}

export interface TypeSpec {
  type: string;
  tables: TableSpec[];
}

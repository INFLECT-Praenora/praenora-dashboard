// Types of the dashboard server's API (see src/praenora_dashboard/api/).

export interface Capabilities {
  trace_messages: boolean;
  status_file: boolean;
  json_logs: boolean;
  trace_timings: boolean;
  control_api: boolean;
  serve: boolean;
}

export interface RuntimeInfo {
  version: string;
  sdk?: string | null;
  platform?: string | null;
  compiler?: string | null;
  build_type?: string | null;
  formats: Record<string, string>;
  capabilities: Capabilities;
}

export interface GitInfo {
  source_dir: string;
  commit?: string | null;
  branch?: string | null;
  describe?: string | null;
  dirty: boolean;
}

export interface RuntimeEntry {
  id: string;
  name: string;
  kind: "release" | "local";
  binary: string;
  root: string;
  info?: RuntimeInfo | null;
  git?: GitInfo | null;
  support?: "supported" | "experimental" | "unknown-format" | null;
  status: "ok" | "missing" | "error";
  error?: string | null;
  probed_at?: string | null;
  label: string;
  /** The example workflows installed with the runtime (its examples archive), if any. */
  examples?: string | null;
}

export interface ReleaseView {
  version: string;
  published_at?: string | null;
  prerelease: boolean;
  asset: { name: string; size: number } | null;
  /** The examples archive made with `asset`, from v0.3.0. */
  examples?: { name: string; size: number } | null;
  installed: boolean;
}

/** Where a workspace's runs start: in their run directory, or in their configuration's. */
export type RunCwd = "run" | "config";

export interface Workspace {
  id: string;
  name: string;
  root: string;
  module_paths: string[];
  provider_paths: string[];
  catalog_paths: string[];
  run_cwd: RunCwd;
}

export interface DirEntry {
  name: string;
  path: string;
}

/** A server folder and its subfolders, from `GET /api/fs/dirs`. */
export interface DirListing {
  path: string;
  parent: string | null;
  dirs: DirEntry[];
  /** `path` relative to the requested base (with `/`), when it lies under it. */
  relative: string | null;
}

export interface ConfigEntry {
  path: string;
  workflow?: { name?: string; version?: string } | null;
}

export interface Port {
  name: string;
  type?: string | null;
  type_version?: string | null;
  required?: boolean | null;
}

export interface GraphNode {
  id: string;
  kind: "input" | "step" | "output";
  label: string;
  capability?: string | null;
  module?: string | null;
  ports_in: Port[];
  ports_out: Port[];
}

export interface GraphEdge {
  id: string;
  source: string;
  source_port: string;
  target: string;
  target_port: string;
  type?: string | null;
  type_version?: string | null;
  delay: number;
}

export interface WorkflowGraph {
  workflow: { name?: string; version?: string };
  summary?: string | null;
  schedule: string[];
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface RunOverrides {
  ticks?: number | null;
  seed?: number | null;
  isolation?: "in-process" | "process" | null;
  trace_messages: boolean;
  trace_timings: boolean;
}

export interface ErrorDoc {
  name?: string;
  code?: number | null;
  message?: string;
  diagnostics?: Array<{ severity?: string; code?: string; message?: string }>;
  [key: string]: unknown;
}

export interface Attachment {
  id: string;
  address: string;
  runs: string[];
  error: string | null;
}

export interface RunRecord {
  id: string;
  name: string;
  source: "dashboard" | "imported" | "attached";
  runtime_id?: string | null;
  workspace_id?: string | null;
  config?: string | null;
  overrides: RunOverrides;
  state: string;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  exit_code?: number | null;
  fingerprint?: string | null;
  workflow?: { name?: string; version?: string } | null;
  error?: ErrorDoc | null;
  /** The run's directory. */
  dir: string;
  /** The directory a dashboard run started in. */
  cwd?: string | null;
  /** Files of an imported run that are links to outside its directory: the server reads none. */
  linked_outside?: string[];
  live: boolean;
}

export interface Invocation {
  step: string;
  module: string | null;
  duration_ns: number;
  rel_end_ns: number;
}

export interface TickSummary {
  tick: number;
  logical_time: number | null;
  duration_ns: number | null;
  rel_end_ns: number | null;
  invocations: Invocation[];
}

export interface StepStats {
  module: string | null;
  count: number;
  total_ns: number;
  min_ns: number | null;
  max_ns: number | null;
}

export interface Active {
  kind?: "active";
  phase: "idle" | "starting" | "tick" | "outputs" | "finished";
  tick: number | null;
  step: string | null;
}

export interface StepStatus {
  step: string;
  module_name?: string | null;
  module_version?: string | null;
  state?: string | null;
  invocations: number;
  succeeded: number;
  failed: number;
  timed_out: number;
  cancelled: number;
  last_duration_ns?: number | null;
  mean_duration_ns?: number | null;
  max_duration_ns?: number | null;
  last_error?: ErrorDoc | null;
  timings?: {
    load_ns?: number | null;
    invocations?: Record<string, number>;
    calls?: Record<string, { duration_ns: number; outcome: string } | null>;
    services?: Record<string, { calls: number; total_ns: number }>;
  } | null;
}

export interface StatusSnapshot {
  generated_at?: string;
  runtime_version?: string;
  workflow: {
    name?: string;
    version?: string;
    state: string;
    health?: string;
    ticks_completed: number;
    uptime_ns?: number;
    last_error?: ErrorDoc | null;
    timings?: Record<string, number | null> | null;
  };
  steps: StepStatus[];
}

export interface Summary {
  schedule: string[];
  state: string;
  started_at: string | null;
  finished_at: string | null;
  error: ErrorDoc | null;
  ticks: TickSummary[];
  steps: Record<string, StepStats>;
  log_count: number;
  message_count: number;
  has_timings: boolean;
  status: StatusSnapshot | null;
  active: Active;
}

export interface LogRecord {
  idx: number;
  timestamp: string;
  level: string;
  severity: number;
  logger: string;
  body: string;
  attributes: Record<string, unknown>;
}

export interface TraceEntry {
  idx: number;
  offset: number;
  length: number;
  tick: number | null;
  step: string | null;
  direction: "in" | "out" | null;
  port: string | null;
  phase: string | null;
  type: string | null;
  source: string | null;
}

export interface TraceRecord {
  tick: number | null;
  step: string;
  direction?: "in" | "out";
  port?: string | null;
  envelope?: { data?: unknown; type?: string; source?: string; [k: string]: unknown } | null;
  diagnostics?: unknown;
  [k: string]: unknown;
}

export interface Span {
  name: string;
  cat: string;
  ts_us: number;
  dur_us: number;
  pid: number;
  tid: number;
  args: Record<string, unknown>;
}

export interface Track {
  pid: number;
  tid: number;
  name: string;
  sort_index: number;
  process?: string | null;
}

export interface TimingProfile {
  tracks: Track[];
  spans: Span[];
}

export type RunEvent =
  | { kind: "run.state"; state: string; at?: string | null; error?: ErrorDoc | null }
  | { kind: "step.ready"; step: string; module?: string | null; at?: string | null }
  | {
      kind: "invocation";
      tick: number;
      step: string;
      module?: string | null;
      duration_ns: number;
      end_ns: number;
      rel_end_ns: number | null;
    }
  | {
      kind: "tick";
      tick: number;
      logical_time?: number | null;
      duration_ns: number;
      end_ns: number;
      rel_end_ns: number | null;
    }
  | { kind: "log"; record: LogRecord }
  | { kind: "status"; snapshot: StatusSnapshot }
  | { kind: "message"; entry: TraceEntry }
  | ({ kind: "active" } & Active)
  | { kind: "timings"; spans: number };

export type StreamMessage =
  | { type: "hello"; live: boolean; summary: Summary }
  | { type: "events"; events: RunEvent[] }
  | { type: "end" }
  | { type: "resync" };

// Typed client of the dashboard server's REST API and run stream.
import type { Attachment, ConfigEntry, DirListing, LogRecord, ReleaseView, RunOverrides, RunRecord, RuntimeEntry, StatusSnapshot, StreamMessage, Summary, TimingProfile, TraceEntry, TraceRecord, WorkflowGraph, Workspace } from "./types";

const TOKEN_KEY = "praenora.token";

export const token = {
  get: (): string | null => localStorage.getItem(TOKEN_KEY),
  set: (value: string | null) =>
    value ? localStorage.setItem(TOKEN_KEY, value) : localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public detail: unknown,
  ) {
    super(typeof detail === "string" ? detail : describe(detail) ?? `HTTP ${status}`);
  }
}

function describe(detail: unknown): string | undefined {
  if (detail && typeof detail === "object" && "message" in detail) {
    const d = detail as { name?: string; message: string };
    return d.name ? `${d.name}: ${d.message}` : d.message;
  }
  return undefined;
}

type Query = Record<string, string | number | boolean | null | undefined>;

function url(path: string, query?: Query): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) params.set(k, String(v));
  const qs = params.toString();
  return `/api${path}${qs ? `?${qs}` : ""}`;
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  const headers: Record<string, string> = {};
  const t = token.get();
  if (t) headers.Authorization = `Bearer ${t}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(url(path, query), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  const doc = text ? JSON.parse(text) : undefined;
  if (!response.ok) throw new ApiError(response.status, doc?.detail ?? doc ?? response.statusText);
  return doc as T;
}

const get = <T>(path: string, query?: Query) => request<T>("GET", path, undefined, query);
const post = <T>(path: string, body: unknown = {}) => request<T>("POST", path, body);
const put = <T>(path: string, body: unknown) => request<T>("PUT", path, body);
const del = (path: string) => request<void>("DELETE", path);

export interface RunRequest {
  runtime_id: string;
  workspace_id: string;
  config: string;
  name?: string;
  overrides: RunOverrides;
}

export type WorkspaceBody = Omit<Workspace, "id">;

export const api = {
  info: () => get<{ version: string; platform: string; auth_required: boolean }>("/info"),
  runtimes: () => get<RuntimeEntry[]>("/runtimes"),
  addRuntime: (path: string, name?: string) => post<RuntimeEntry>("/runtimes", { path, name }),
  refreshRuntime: (id: string) => post<RuntimeEntry>(`/runtimes/${id}/refresh`),
  removeRuntime: (id: string) => del(`/runtimes/${id}`),
  releases: (refresh = false) =>
    get<{ platform: string; releases: ReleaseView[] }>("/releases", { refresh }),
  installRelease: (version: string, examples = false) =>
    post<RuntimeEntry>(`/releases/${version}/install${examples ? "?examples=true" : ""}`),

  workspaces: () => get<Workspace[]>("/workspaces"),
  createWorkspace: (body: WorkspaceBody) => post<Workspace>("/workspaces", body),
  updateWorkspace: (id: string, body: WorkspaceBody) => put<Workspace>(`/workspaces/${id}`, body),
  deleteWorkspace: (id: string) => del(`/workspaces/${id}`),
  configs: (id: string) => get<ConfigEntry[]>(`/workspaces/${id}/configs`),
  workspaceGraph: (id: string, config: string, runtimeId: string) =>
    get<WorkflowGraph>(`/workspaces/${id}/graph`, { config, runtime_id: runtimeId }),
  validate: (id: string, config: string, runtimeId: string) =>
    post<{ ok: boolean; diagnostics: unknown[] }>(`/workspaces/${id}/validate`, {
      config,
      runtime_id: runtimeId,
    }),

  runs: () => get<RunRecord[]>("/runs"),
  startRun: (req: RunRequest) => post<RunRecord>("/runs", req),
  importRun: (path: string, name?: string) => post<RunRecord>("/runs/import", { path, name }),
  run: (id: string) => get<RunRecord>(`/runs/${id}`),
  stopRun: (id: string) => post<RunRecord>(`/runs/${id}/stop`),
  deleteRun: (id: string) => del(`/runs/${id}`),
  attachments: () => get<Attachment[]>("/attachments"),
  attach: (address: string, token?: string) => post<Attachment>("/attachments", { address, token }),
  detach: (id: string) => del(`/attachments/${id}`),
  runGraph: (id: string) => get<WorkflowGraph>(`/runs/${id}/graph`),
  timeline: (id: string) => get<Summary>(`/runs/${id}/timeline`),
  statusHistory: (id: string) => get<StatusSnapshot[]>(`/runs/${id}/status-history`),
  logs: (id: string, q: { tick?: number | null; level?: string; step?: string; offset?: number; limit?: number; tail?: boolean }) =>
    get<{ total: number; records: LogRecord[] }>(`/runs/${id}/logs`, q),
  messages: (id: string, q: { tick?: number | null; step?: string | null }) =>
    get<TraceEntry[]>(`/runs/${id}/messages`, q),
  message: (id: string, idx: number) => get<TraceRecord>(`/runs/${id}/messages/${idx}`),
  timings: (id: string) => get<TimingProfile>(`/runs/${id}/timings`),
  timingsFileUrl: (id: string) => url(`/runs/${id}/files/timings.json`),

  dirs: (path?: string, base?: string, hidden = false) =>
    get<DirListing>("/fs/dirs", { path: path || undefined, base: base || undefined, hidden }),

  layouts: () => get<Array<{ name: string; updated_at: string }>>("/layouts"),
  layout: (name: string) => get<{ name: string; layout: object }>(`/layouts/${encodeURIComponent(name)}`),
  saveLayout: (name: string, layout: object) => put(`/layouts/${encodeURIComponent(name)}`, { layout }),
  deleteLayout: (name: string) => del(`/layouts/${encodeURIComponent(name)}`),
};

/** Open a run's stream; returns a function that closes it. */
export function openStream(
  runId: string,
  onMessage: (message: StreamMessage) => void,
  onClose: (code: number) => void,
): () => void {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const t = token.get();
  const qs = t ? `?token=${encodeURIComponent(t)}` : "";
  const socket = new WebSocket(`${scheme}://${location.host}/api/runs/${runId}/stream${qs}`);
  let closed = false;
  socket.onmessage = (event) => onMessage(JSON.parse(event.data) as StreamMessage);
  socket.onclose = (event) => {
    if (!closed) onClose(event.code);
  };
  return () => {
    closed = true;
    socket.close();
  };
}

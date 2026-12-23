// Typed client of the dashboard server's REST API and run stream.
import type { Attachment, ConfigEntry, DirListing, LogRecord, ReleaseView, RunCwd, RunOverrides, RunRecord, RuntimeEntry, StatusSnapshot, StreamMessage, Summary, TimingProfile, TraceEntry, TraceRecord, WorkflowGraph, Workspace } from "./types";
import type { StreamsAnswer } from "../viz/messageStore";
import type { Message } from "../viz/table";

/** A saved view of the Plot panel, as the server keeps it. */
export interface ViewDoc {
  id: string;
  name: string;
  about: string;
  updated_at: string;
  /** A plot document, if it is one (viz/doc.ts). */
  plot: object;
}

type ViewBody = Pick<ViewDoc, "name" | "about" | "plot">;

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
  // What the server's models refuse comes as a list.
  if (Array.isArray(detail)) return describe(detail[0]);
  if (detail && typeof detail === "object" && "msg" in detail) return String(detail.msg);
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

function authorization(): Record<string, string> {
  const t = token.get();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

async function failure(response: Response): Promise<ApiError> {
  const text = await response.text();
  const doc = text ? JSON.parse(text) : undefined;
  return new ApiError(response.status, doc?.detail ?? doc ?? response.statusText);
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  const headers = authorization();
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(url(path, query), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  if (!response.ok) throw await failure(response);
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** A file served by the API, fetched with the token (a plain link would send none). */
async function file(path: string): Promise<Blob> {
  const response = await fetch(url(path), { headers: authorization() });
  if (!response.ok) throw await failure(response);
  return response.blob();
}

const get = <T>(path: string, query?: Query) => request<T>("GET", path, undefined, query);
const post = <T>(path: string, body: unknown = {}) => request<T>("POST", path, body);
const put = <T>(path: string, body: unknown) => request<T>("PUT", path, body);
const del = (path: string, query?: Query) => request<void>("DELETE", path, undefined, query);

export interface RunRequest {
  runtime_id: string;
  workspace_id: string;
  config: string;
  name?: string;
  overrides: RunOverrides;
}

export type WorkspaceBody = Omit<Workspace, "id" | "run_cwd"> & { run_cwd?: RunCwd };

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
  streams: (id: string, after = 0) => get<StreamsAnswer>(`/runs/${id}/streams`, { after }),
  messageData: (id: string, idx: number[]) =>
    post<{ messages: Message[]; left: number[] }>(`/runs/${id}/message-data`, { idx }),
  timings: (id: string) => get<TimingProfile>(`/runs/${id}/timings`),
  timingsFile: (id: string) => file(`/runs/${id}/files/timings.json`),

  dirs: (path?: string, base?: string, hidden = false) =>
    get<DirListing>("/fs/dirs", { path: path || undefined, base: base || undefined, hidden }),

  layouts: () => get<Array<{ name: string; updated_at: string }>>("/layouts"),
  layout: (name: string) => get<{ name: string; layout: object }>(`/layouts/${encodeURIComponent(name)}`),
  saveLayout: (name: string, layout: object) => put(`/layouts/${encodeURIComponent(name)}`, { layout }),
  deleteLayout: (name: string) => del(`/layouts/${encodeURIComponent(name)}`),

  views: () => get<ViewDoc[]>("/views"),
  createView: (body: ViewBody) => post<ViewDoc>("/views", body),
  /** Replaces a view as it was at `updated_at` (409 if it was changed since), or as it is. */
  replaceView: (id: string, body: ViewBody & { updated_at?: string }) => put<ViewDoc>(`/views/${encodeURIComponent(id)}`, body),
  /** Deletes a view, unless it was changed since this `updated_at`. */
  deleteView: (id: string, updated_at: string) => del(`/views/${encodeURIComponent(id)}`, { updated_at }),
};

/** Open a run's stream; returns a function that closes it. */
export function openStream(
  runId: string,
  onMessage: (message: StreamMessage) => void,
  onClose: (code: number) => void,
): () => void {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  const t = token.get();
  // Browsers cannot set headers on a WebSocket, and a query string lands in access logs: the
  // token goes as a subprotocol (base64url, since subprotocols allow few characters).
  const protocols = t ? ["praenora.stream", `praenora.token.${base64url(t)}`] : [];
  const socket = new WebSocket(`${scheme}://${location.host}/api/runs/${runId}/stream`, protocols);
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

function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

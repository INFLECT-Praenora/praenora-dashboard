// Application state: registries, the selected run (its graph and timeline summary), the replay
// cursor and the selection shared by panels.
import { create } from "zustand";
import { api, openStream } from "../api/client";
import type { RunRecord, RuntimeEntry, Summary, WorkflowGraph, Workspace } from "../api/types";
import { activeAt, clampPos, positions } from "./cursor";
import { applyEvents } from "./timeline";

export type CursorMode = "live" | "paused" | "playing";

export interface Selection {
  kind: "step" | "edge" | "node";
  id: string;
}

export interface Focus {
  /** The tick shown: the executing one live, the cursor's otherwise. */
  tick: number | null;
  /** The step executing (live) or at the cursor (replay). */
  step: string | null;
  /** The tick whose data (messages, logs) is shown: the last completed one when live. */
  dataTick: number | null;
  executing: boolean;
}

interface State {
  runtimes: RuntimeEntry[];
  workspaces: Workspace[];
  runs: RunRecord[];
  error: string | null;
  needsToken: boolean;

  runId: string | null;
  run: RunRecord | null;
  graph: WorkflowGraph | null;
  summary: Summary | null;
  live: boolean;
  /** The run stream dropped and is being reopened. */
  reconnecting: boolean;
  cursor: { mode: CursorMode; pos: number; speed: number };
  selection: Selection | null;

  setError: (error: unknown) => void;
  setNeedsToken: (value: boolean) => void;
  refreshRuntimes: () => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  refreshRuns: () => Promise<void>;
  selectRun: (id: string | null) => Promise<void>;
  setPos: (pos: number) => void;
  stepBy: (delta: number) => void;
  play: () => void;
  pause: () => void;
  followLive: () => void;
  setSpeed: (speed: number) => void;
  select: (selection: Selection | null) => void;
}

let closeStream: (() => void) | null = null;

/** Waits before reopening a dropped run stream: doubled after each failed attempt, up to the max. */
const RECONNECT_MS = 500;
const RECONNECT_MAX_MS = 10_000;
/** Close codes of a server that refused the stream (no token, no such run): reopening won't help. */
const REFUSED = new Set([4401, 4404]);

function lastPos(summary: Summary | null): number {
  return summary ? Math.max(0, positions(summary).length - 1) : 0;
}

export const useStore = create<State>((set, get) => ({
  runtimes: [],
  workspaces: [],
  runs: [],
  error: null,
  needsToken: false,
  runId: null,
  run: null,
  graph: null,
  summary: null,
  live: false,
  reconnecting: false,
  cursor: { mode: "paused", pos: 0, speed: 4 },
  selection: null,

  setError: (error) => {
    const message = error instanceof Error ? error.message : error ? String(error) : null;
    if (error && typeof error === "object" && "status" in error && error.status === 401) {
      set({ needsToken: true });
    }
    set({ error: message });
  },
  setNeedsToken: (value) => set({ needsToken: value }),
  refreshRuntimes: async () => {
    try {
      set({ runtimes: await api.runtimes() });
    } catch (e) {
      get().setError(e);
    }
  },
  refreshWorkspaces: async () => {
    try {
      set({ workspaces: await api.workspaces() });
    } catch (e) {
      get().setError(e);
    }
  },
  refreshRuns: async () => {
    try {
      const runs = await api.runs();
      const runId = get().runId;
      set({ runs, run: runs.find((r) => r.id === runId) ?? get().run });
    } catch (e) {
      get().setError(e);
    }
  },

  selectRun: async (id) => {
    closeStream?.();
    closeStream = null;
    set({ runId: id, run: null, graph: null, summary: null, live: false, reconnecting: false, selection: null });
    if (!id) return;
    try {
      const [run, graph] = await Promise.all([api.run(id), api.runGraph(id).catch(() => null)]);
      if (get().runId !== id) return;
      set({ run, graph });
    } catch (e) {
      get().setError(e);
      return;
    }
    // A dropped stream is reopened while the run stays selected; the server's hello resyncs it.
    let close: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = RECONNECT_MS;
    let synced = false;
    closeStream = () => {
      clearTimeout(timer);
      close?.();
    };
    const connect = () => {
      let ended = false;
      close = openStream(
        id,
        (message) => {
          if (get().runId !== id) return;
          if (message.type === "hello") {
            const summary = message.summary;
            const cursor = get().cursor;
            delay = RECONNECT_MS;
            set({
              summary,
              live: message.live,
              reconnecting: false,
              // A resync leaves a cursor the user moved where it was.
              cursor:
                synced && cursor.mode !== "live"
                  ? { ...cursor, pos: clampPos(summary, cursor.pos) }
                  : cursorOnHello(summary, message.live, cursor),
            });
            synced = true;
          } else if (message.type === "events") {
            const summary = applyEvents(get().summary ?? emptySummary(), message.events);
            const cursor = get().cursor;
            set({
              summary,
              cursor: cursor.mode === "live" ? { ...cursor, pos: lastPos(summary) } : cursor,
            });
            if (message.events.some((e) => e.kind === "run.state")) void get().refreshRuns();
          } else if (message.type === "end") {
            ended = true;
            const { cursor, live } = get();
            set({ live: false, cursor: cursor.mode === "live" ? { ...cursor, mode: "paused" } : cursor });
            void get().refreshRuns();
            if (!live) return; // its timeline came whole
            // The finished run may hold more than was followed, such as its recorded outputs.
            const followed = cursor.mode === "live";
            api.timeline(id).then((summary) => {
              const at = get().cursor;
              const moved = !followed || at.pos !== cursor.pos || at.mode !== "paused";
              if (get().runId === id) set({ summary, cursor: { ...at, pos: moved ? clampPos(summary, at.pos) : lastPos(summary) } });
            }, get().setError);
          } else if (message.type === "resync") {
            close?.();
            connect();
          }
        },
        (code) => {
          if (get().runId !== id || ended) return;
          if (REFUSED.has(code)) {
            set({ live: false, reconnecting: false });
            if (code === 4401) get().setNeedsToken(true);
            return;
          }
          set({ reconnecting: true });
          timer = setTimeout(connect, delay);
          delay = Math.min(delay * 2, RECONNECT_MAX_MS);
        },
      );
    };
    connect();
  },

  setPos: (pos) => {
    const { summary, cursor } = get();
    if (!summary) return;
    set({ cursor: { ...cursor, mode: cursor.mode === "playing" ? "playing" : "paused", pos: clampPos(summary, pos) } });
  },
  stepBy: (delta) => {
    const { summary, cursor } = get();
    if (!summary) return;
    set({ cursor: { ...cursor, mode: "paused", pos: clampPos(summary, cursor.pos + delta) } });
  },
  play: () => {
    const { summary, cursor } = get();
    if (!summary) return;
    const atEnd = cursor.pos >= lastPos(summary);
    set({ cursor: { ...cursor, mode: "playing", pos: atEnd && !get().live ? 0 : cursor.pos } });
  },
  pause: () => set({ cursor: { ...get().cursor, mode: "paused" } }),
  followLive: () => set({ cursor: { ...get().cursor, mode: "live", pos: lastPos(get().summary) } }),
  setSpeed: (speed) => set({ cursor: { ...get().cursor, speed } }),
  select: (selection) => set({ selection }),
}));

export function emptySummary(): Summary {
  return {
    schedule: [],
    state: "created",
    started_at: null,
    finished_at: null,
    error: null,
    ticks: [],
    steps: {},
    log_count: 0,
    message_count: 0,
    has_timings: false,
    status: null,
    active: { phase: "idle", tick: null, step: null },
  };
}

export function lastCompletedTick(summary: Summary): number | null {
  for (let i = summary.ticks.length - 1; i >= 0; i--) {
    if (summary.ticks[i].duration_ns !== null) return summary.ticks[i].tick;
  }
  return null;
}

/** Where the cursor starts when a run is opened: following it live, or paused at its end. */
export function cursorOnHello(summary: Summary, live: boolean, cursor: State["cursor"]): State["cursor"] {
  return { ...cursor, mode: live ? "live" : "paused", pos: lastPos(summary) };
}

export function focusOf(summary: Summary | null, mode: CursorMode, pos: number, live: boolean): Focus {
  if (!summary) return { tick: null, step: null, dataTick: null, executing: false };
  if (mode === "live" && live) {
    const a = summary.active;
    const executing = a.phase === "tick" || a.phase === "starting";
    return { tick: a.tick, step: a.step, dataTick: lastCompletedTick(summary), executing };
  }
  const at = activeAt(summary, pos);
  return { tick: at?.tick ?? null, step: at?.step ?? null, dataTick: at?.tick ?? null, executing: false };
}

export function useFocus(): Focus {
  const summary = useStore((s) => s.summary);
  const mode = useStore((s) => s.cursor.mode);
  const pos = useStore((s) => s.cursor.pos);
  const live = useStore((s) => s.live);
  return focusOf(summary, mode, pos, live);
}

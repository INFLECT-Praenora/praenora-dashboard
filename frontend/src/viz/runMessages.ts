// The selected run's messages and what its plots share: the colors of categories, the highlight.
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { create } from "zustand";
import { api } from "../api/client";
import { useThrottled } from "../hooks/useThrottled";
import { useStore } from "../state/store";
import type { ColorMemory } from "./colors";
import { MessageStore } from "./messageStore";
import { tablesOf, type Message, type Table } from "./table";
import { sampleIdx, type StreamSample } from "./views";

export interface RunMessages {
  runId: string;
  messages: MessageStore;
  colors: ColorMemory;
}

/** How often a live run's plots look for new messages, in milliseconds. */
export const LIVE_MS = 500;

interface Highlight {
  highlight: { kind: string; id: string } | null;
  setHighlight: (highlight: Highlight["highlight"]) => void;
}

/** The candidate, draw or series picked in a plot: every plot dims the others. */
export const useHighlight = create<Highlight>((set) => ({
  highlight: null,
  setHighlight: (highlight) => set({ highlight }),
}));

let current: RunMessages | null = null;

export function messagesOfRun(runId: string): RunMessages {
  if (current?.runId !== runId) {
    current = {
      runId,
      colors: new Map(),
      messages: new MessageStore({
        streams: (after) => api.streams(runId, after),
        messageData: (idx) => api.messageData(runId, idx),
      }),
    };
  }
  return current;
}

// A run's messages can be large: they go when another run is selected.
useStore.subscribe((state, before) => {
  if (state.runId === before.runId) return;
  if (current?.runId !== state.runId) current = null;
  useHighlight.setState({ highlight: null });
});

/** The run's messages, looked up again as it runs; the component renders again when they change. */
export function useRunMessages(runId: string): RunMessages {
  const run = useMemo(() => messagesOfRun(runId), [runId]);
  const live = useStore((s) => s.live);
  const count = useThrottled(
    useStore((s) => s.summary?.message_count ?? 0),
    live ? LIVE_MS : 0,
  );
  // `live` too: at its end, a run may give outputs that were only recorded.
  useEffect(() => void run.messages.refresh(), [run, count, live]);
  useSyncExternalStore(run.messages.subscribe, run.messages.version);
  return run;
}

const sampled = new WeakMap<Message, { of: string; tables: Table[] }>();

const alike = (a: StreamSample[], b: StreamSample[]) =>
  a.length === b.length && a.every(({ stream, tables }, i) => tables === b[i].tables && stream.source === b[i].stream.source && stream.type === b[i].stream.type);

/**
 * Each stream with the tables of a few of its messages, once one is loaded; it loads them only when
 * `on`. They are the same as long as their tables are, though the streams may have more messages.
 */
export function useSamples({ messages }: RunMessages, owner: string, on = true): StreamSample[] {
  const { streams } = messages;
  useEffect(() => {
    if (on) messages.want(owner, streams.flatMap(sampleIdx));
    return () => messages.release(owner);
  }, [messages, streams, owner, on]);
  const last = useRef<StreamSample[]>([]);
  const samples = streams.flatMap((stream) => {
    const loaded = sampleIdx(stream).flatMap((idx) => messages.message(idx) ?? []);
    const latest = loaded.at(-1);
    if (!latest) return [];
    let known = sampled.get(latest);
    const of = loaded.map((m) => m.idx).join();
    if (known?.of !== of) sampled.set(latest, (known = { of, tables: tablesOf(stream.type, loaded) }));
    return [{ stream, tables: known.tables }];
  });
  if (!alike(samples, last.current)) last.current = samples;
  return last.current;
}

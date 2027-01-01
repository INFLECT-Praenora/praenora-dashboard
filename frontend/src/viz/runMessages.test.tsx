import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { RUNS } from "./__fixtures__/runs";
import { messagesOfRun, useRunMessages, useSamples } from "./runMessages";
import type { StreamSample } from "./views";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("gives the same samples while their tables are the same, however often it renders", async () => {
  const run = RUNS.synthetic;
  vi.spyOn(api, "streams").mockImplementation(async (_, after = 0) => (after ? { ...run.streams, streams: [] } : run.streams));
  vi.spyOn(api, "messageData").mockImplementation(async (_, idx) => ({ messages: run.messages.filter((m) => idx.includes(m.idx)), left: [] }));
  const seen: StreamSample[][] = [];
  function Probe() {
    seen.push(useSamples(useRunMessages("samples"), "probe"));
    return null;
  }
  const { rerender } = render(<Probe />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  const last = seen.at(-1)!;
  expect(last).toHaveLength(run.streams.streams.length);
  rerender(<Probe />);
  expect(seen.at(-1)).toBe(last);
  // Another message of a stream whose sample it does not become.
  const [first] = run.streams.streams;
  vi.mocked(api.streams).mockResolvedValue({ next: 901, streams: [{ ...first, idx: [900], ticks: [9], logical_times: [9], bytes: [1] }] });
  await act(async () => { await messagesOfRun("samples").messages.refresh(); });
  expect(messagesOfRun("samples").messages.streams[0].idx).toContain(900);
  expect(seen.at(-1)).toBe(last);
});

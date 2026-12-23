import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "./__fixtures__/v0.2.0-events.json";
import { api } from "../api/client";
import type { RunRecord, StreamMessage, Summary } from "../api/types";
import { cursorOnHello, focusOf, lastCompletedTick, useStore } from "./store";
import { positions } from "./cursor";

const final = fixture.final as unknown as Summary;

describe("the run stream", () => {
  class FakeSocket {
    static opened: FakeSocket[] = [];
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    constructor(readonly url: string) {
      FakeSocket.opened.push(this);
    }
    receive(message: StreamMessage) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
    drop(code = 1006) {
      this.onclose?.({ code });
    }
    close() {}
  }
  const sockets = FakeSocket.opened;
  const hello = (live = true): StreamMessage => ({ type: "hello", live, summary: final });

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.spyOn(api, "run").mockResolvedValue({ id: "r1" } as RunRecord);
    vi.spyOn(api, "runGraph").mockRejectedValue(new Error("no graph"));
    vi.spyOn(api, "runs").mockResolvedValue([]);
    sockets.length = 0;
    useStore.setState({ needsToken: false, cursor: { mode: "paused", pos: 0, speed: 4 } });
    await useStore.getState().selectRun("r1");
  });

  afterEach(async () => {
    await useStore.getState().selectRun(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reconnects after the stream drops, and resyncs from the server's hello", () => {
    sockets[0].receive(hello());
    sockets[0].drop();
    expect(useStore.getState().reconnecting).toBe(true);
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(2);
    expect(sockets[1].url).toBe(sockets[0].url);
    const later: Summary = { ...final, log_count: final.log_count + 1 };
    sockets[1].receive({ type: "hello", live: true, summary: later });
    expect(useStore.getState()).toMatchObject({ reconnecting: false, live: true, summary: later });
  });

  it("reads the timeline again when the run ends: outputs may have been recorded late", async () => {
    const complete: Summary = { ...final, message_count: 99 };
    vi.spyOn(api, "timeline").mockResolvedValue(complete);
    sockets[0].receive(hello());
    sockets[0].receive({ type: "end" });
    await vi.waitFor(() => expect(useStore.getState().summary).toBe(complete));
    expect(api.timeline).toHaveBeenCalledWith("r1");
  });

  it("does not read again the timeline of a run that had ended before", async () => {
    vi.spyOn(api, "timeline").mockResolvedValue(final);
    sockets[0].receive({ type: "hello", live: false, summary: final });
    sockets[0].receive({ type: "end" });
    await vi.advanceTimersByTimeAsync(10);
    expect(api.timeline).not.toHaveBeenCalled();
  });

  it("waits twice as long after each failed attempt, and from the start once connected", () => {
    sockets[0].drop();
    vi.advanceTimersByTime(500);
    sockets[1].drop();
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
    sockets[2].receive(hello());
    sockets[2].drop();
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(4);
  });

  it("does not reconnect once the run has ended", () => {
    sockets[0].receive(hello());
    sockets[0].receive({ type: "end" });
    sockets[0].drop(1000);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(useStore.getState()).toMatchObject({ reconnecting: false, live: false });
  });

  it("stops reconnecting when the run is no longer selected", async () => {
    sockets[0].drop();
    await useStore.getState().selectRun(null);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(useStore.getState().reconnecting).toBe(false);
  });

  it("does not reconnect when the server refuses the stream, and asks for a token on 4401", async () => {
    sockets[0].drop(4404);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(useStore.getState()).toMatchObject({ reconnecting: false, needsToken: false });
    await useStore.getState().selectRun("r1");
    sockets[1].drop(4401);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
    expect(useStore.getState()).toMatchObject({ reconnecting: false, needsToken: true });
  });

  it("leaves a paused cursor where it was when the stream resyncs", () => {
    sockets[0].receive(hello());
    useStore.getState().setPos(3);
    sockets[0].drop();
    vi.advanceTimersByTime(500);
    sockets[1].receive(hello());
    expect(useStore.getState().cursor).toMatchObject({ mode: "paused", pos: 3 });
  });
});

describe("focusOf", () => {
  it("follows the cursor in replay", () => {
    expect(focusOf(final, "paused", 5, false)).toEqual({
      tick: 2,
      step: "predict",
      dataTick: 2,
      executing: false,
    });
  });

  it("shows the executing step and the last completed tick when live", () => {
    const running: Summary = { ...final, active: { phase: "tick", tick: 12, step: "estimate" } };
    expect(focusOf(running, "live", 0, true)).toEqual({
      tick: 12,
      step: "estimate",
      dataTick: 11,
      executing: true,
    });
    expect(lastCompletedTick({ ...final, ticks: [] })).toBeNull();
  });
});

describe("cursorOnHello", () => {
  const cursor = { mode: "playing" as const, pos: 3, speed: 10 };
  const last = positions(final).length - 1;

  it("opens a finished run paused at its end, so panels show the final state", () => {
    expect(cursorOnHello(final, false, cursor)).toEqual({ mode: "paused", pos: last, speed: 10 });
  });

  it("follows a live run", () => {
    expect(cursorOnHello(final, true, cursor)).toEqual({ mode: "live", pos: last, speed: 10 });
  });
});

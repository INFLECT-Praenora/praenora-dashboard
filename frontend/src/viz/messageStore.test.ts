import { describe, expect, it, vi } from "vitest";
import { message, RUNS } from "./__fixtures__/runs";
import { MessageStore, type Source } from "./messageStore";
import type { Message } from "./table";

const MB = 1024 * 1024;
const entry = (idx: number, tick: number, bytes = 100) => ({ idx, tick, bytes });

/** A server with the messages of one stream; answers at most `per` a time. */
function server(entries: Array<{ idx: number; tick: number; bytes: number }>, per = Infinity) {
  const list = [...entries];
  const asked: number[][] = [];
  const source: Source = {
    streams: vi.fn(async (after: number) => {
      const fresh = list.filter((e) => e.idx >= after);
      const next = list.length === 0 ? 0 : list[list.length - 1].idx + 1;
      const stream = {
        source: "s.p", type: "t", type_version: "1", idx: fresh.map((e) => e.idx), ticks: fresh.map((e) => e.tick),
        logical_times: fresh.map(() => null), bytes: fresh.map((e) => e.bytes),
      };
      return { next, streams: fresh.length ? [stream] : [] };
    }),
    messageData: vi.fn(async (idx: number[]) => {
      asked.push(idx);
      const served = idx.slice(0, per);
      const messages: Message[] = served.map((i) => message({ i }, { idx: i, tick: list.find((e) => e.idx === i)!.tick }));
      return { messages, left: idx.slice(served.length) };
    }),
  };
  return { source, asked, list };
}

const settled = async (store: MessageStore) => {
  for (let i = 0; i < 50 && store.loading; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r));
};

describe("the messages of a run", () => {
  it("lists the streams, and only asks for what is new", async () => {
    const { source, list } = server([entry(0, 0), entry(1, 1)]);
    const store = new MessageStore(source);
    await store.refresh();
    expect(store.streams[0].ticks).toEqual([0, 1]);
    const before = store.streams[0];
    list.push(entry(2, 2));
    await store.refresh();
    expect(source.streams).toHaveBeenLastCalledWith(2);
    expect(store.streams[0].ticks).toEqual([0, 1, 2]);
    expect(store.streams[0]).not.toBe(before);
  });

  it("starts over when the server's index did", async () => {
    const { source, list } = server([entry(0, 0), entry(1, 1), entry(2, 2)]);
    const store = new MessageStore(source);
    await store.refresh();
    list.splice(1);
    await store.refresh();
    expect(store.streams[0].ticks).toEqual([0]);
  });

  it("reads the index again when asked to while it reads it: a run's last messages may come then", async () => {
    const { source, list } = server([entry(0, 0)]);
    const store = new MessageStore(source);
    const polled = store.refresh();
    list.push(entry(1, 1), entry(2, 2));
    await Promise.all([polled, store.refresh(), store.refresh()]);
    expect(store.streams[0].ticks).toEqual([0, 1, 2]);
    expect(source.streams).toHaveBeenCalledTimes(2);
  });

  it("has no other contents when nothing came", async () => {
    const { source, list } = server([entry(0, 0)]);
    const store = new MessageStore(source);
    await store.refresh();
    const [contents, streams] = [store.contents(), store.streams];
    await store.refresh();
    expect([store.contents(), store.streams]).toEqual([contents, streams]);
    list.push(entry(1, 1));
    await store.refresh();
    expect(store.contents()).not.toBe(contents);
  });

  it("gives messages by another function once it started over, so that nothing made of the old ones is used", async () => {
    const { source, list } = server([entry(0, 0), entry(1, 1)]);
    const store = new MessageStore(source);
    await store.refresh();
    const old = store.message;
    await store.refresh();
    expect(store.message).toBe(old);
    list.splice(1);
    await store.refresh();
    expect(store.message).not.toBe(old);
  });

  it("forgets an error once a later request succeeds, and tries again what else a plot wants", async () => {
    const { source } = server([entry(0, 0), entry(1, 1)]);
    const store = new MessageStore(source);
    await store.refresh();
    vi.mocked(source.messageData).mockRejectedValueOnce(new Error("offline"));
    store.want("a", [0]);
    await settled(store);
    expect(store.error).toBe("offline");
    store.want("a", [0, 1]);
    await settled(store);
    expect([store.message(0)?.idx, store.message(1)?.idx, store.error]).toEqual([0, 1, null]);
  });

  it("loads what is wanted once, however many plots want it", async () => {
    const { source, asked } = server([entry(0, 0), entry(1, 1), entry(2, 2)]);
    const store = new MessageStore(source);
    await store.refresh();
    store.want("a", [0, 1]);
    store.want("b", [1, 2]);
    await settled(store);
    expect([0, 1, 2].map((i) => store.message(i)?.idx)).toEqual([0, 1, 2]);
    expect(asked.flat().sort()).toEqual([0, 1, 2]);
    store.want("a", [0, 1]);
    await settled(store);
    expect(asked.flat()).toHaveLength(3);
  });

  it("asks again for what did not fit in an answer, newest first", async () => {
    const { source, asked } = server([0, 1, 2, 3, 4].map((i) => entry(i, i)), 2);
    const store = new MessageStore(source);
    await store.refresh();
    store.want("a", [0, 1, 2, 3, 4]);
    await settled(store);
    expect(asked[0].slice(0, 2)).toEqual([4, 3]);
    expect(store.message(0)?.idx).toBe(0);
    expect(asked).toHaveLength(3);
  });

  it("tells its listeners, with a version that changes", async () => {
    const { source } = server([entry(0, 0)]);
    const store = new MessageStore(source);
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    const before = store.version();
    await store.refresh();
    expect(heard).toHaveBeenCalled();
    expect(store.version()).not.toBe(before);
    stop();
    heard.mockClear();
    store.want("a", [0]);
    await settled(store);
    expect(heard).not.toHaveBeenCalled();
  });

  it("drops the least recently wanted beyond its limit, never what a plot shows", async () => {
    const { source } = server([0, 1, 2, 3].map((i) => entry(i, i, MB)));
    const store = new MessageStore(source, 2 * MB);
    await store.refresh();
    store.want("a", [0, 1]);
    await settled(store);
    store.want("a", [2]);
    await settled(store);
    expect(store.message(0)).toBeUndefined();
    expect(store.message(1)).toBeDefined();
    store.want("a", [1, 2, 3]);
    await settled(store);
    expect([1, 2, 3].every((i) => store.message(i))).toBe(true);
    store.release("a");
    store.want("b", [0]);
    await settled(store);
    expect(store.message(0)).toBeDefined();
    expect([1, 2, 3].filter((i) => store.message(i))).toHaveLength(1);
  });

  it("reports a failed request, and tries it again at the next refresh, not in a loop", async () => {
    const { source } = server([entry(0, 0)]);
    const store = new MessageStore(source);
    await store.refresh();
    vi.mocked(source.messageData).mockRejectedValueOnce(new Error("no such file"));
    store.want("a", [0]);
    await settled(store);
    expect(store.error).toBe("no such file");
    expect(source.messageData).toHaveBeenCalledTimes(1);
    store.want("a", [0]);
    await settled(store);
    expect(source.messageData).toHaveBeenCalledTimes(1);
    await store.refresh();
    await settled(store);
    expect(store.message(0)).toBeDefined();
    expect(store.error).toBeNull();
  });

  it("does not ask again for a message the server left out", async () => {
    const { source } = server([entry(0, 0), entry(1, 1)]);
    const store = new MessageStore(source);
    await store.refresh();
    vi.mocked(source.messageData).mockResolvedValue({ messages: [], left: [] });
    store.want("a", [0, 1]);
    await settled(store);
    expect(source.messageData).toHaveBeenCalledTimes(1);
    expect(store.loading).toBe(false);
    expect(store.error).toContain("did not give 2 messages");
  });

  it("tells that it started loading, without another content", async () => {
    const { source } = server([entry(0, 0)]);
    const store = new MessageStore(source);
    await store.refresh();
    const [version, contents] = [store.version(), store.contents()];
    store.want("a", [0]);
    expect(store.loading).toBe(true);
    expect(store.version()).not.toBe(version);
    expect(store.contents()).toBe(contents);
    await settled(store);
    expect(store.contents()).not.toBe(contents);
  });

  it("holds the fixture runs' streams", async () => {
    const { streams, messages } = RUNS.synthetic;
    const store = new MessageStore({
      streams: async (after) => (after === 0 ? streams : { next: streams.next, streams: [] }),
      messageData: async (idx) => ({ messages: messages.filter((m) => idx.includes(m.idx)), left: [] }),
    });
    await store.refresh();
    const [first] = store.streams;
    store.want("a", first.idx);
    await settled(store);
    expect(first.idx.map((i) => store.message(i)?.tick)).toEqual(first.ticks);
  });
});

import { describe, expect, it } from "vitest";
import type { TraceRecord } from "../api/types";
import { MessageCache } from "./messageCache";

const record = (step: string): TraceRecord => ({ tick: 0, step });

describe("MessageCache", () => {
  it("keeps the most recently used records, up to its capacity", () => {
    const cache = new MessageCache(2);
    cache.select("r1");
    cache.set("r1", 1, record("a"));
    cache.set("r1", 2, record("b"));
    cache.get("r1", 1);
    cache.set("r1", 3, record("c"));
    expect(cache.get("r1", 2)).toBeUndefined();
    expect(cache.get("r1", 1)).toEqual(record("a"));
    expect(cache.get("r1", 3)).toEqual(record("c"));
    expect(cache.size).toBe(2);
  });

  it("drops a run's records when another run is selected", () => {
    const cache = new MessageCache(10);
    cache.select("r1");
    cache.set("r1", 1, record("a"));
    cache.select("r2");
    expect(cache.size).toBe(0);
    expect(cache.get("r1", 1)).toBeUndefined();
  });

  it("ignores a record of a run no longer selected, such as a late response", () => {
    const cache = new MessageCache(10);
    cache.select("r2");
    cache.set("r1", 1, record("a"));
    expect(cache.size).toBe(0);
  });
});

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useThrottled } from "./useThrottled";

describe("useThrottled", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("passes values straight through when the interval is 0", () => {
    const { result, rerender } = renderHook(({ v }) => useThrottled(v, 0), { initialProps: { v: 1 } });
    rerender({ v: 2 });
    expect(result.current).toBe(2);
  });

  it("shows the first change at once, then at most once per interval, ending on the latest", () => {
    const { result, rerender } = renderHook(({ v }) => useThrottled(v, 500), { initialProps: { v: 1 } });
    rerender({ v: 2 });
    act(() => vi.advanceTimersByTime(0));
    expect(result.current).toBe(2);
    rerender({ v: 3 });
    rerender({ v: 4 });
    act(() => vi.advanceTimersByTime(499));
    expect(result.current).toBe(2);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(4);
  });
});

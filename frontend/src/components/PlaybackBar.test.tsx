import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { emptySummary, useStore } from "../state/store";
import { PlaybackBar } from "./PlaybackBar";

describe("PlaybackBar", () => {
  afterEach(() => {
    cleanup();
    useStore.setState({ summary: null, reconnecting: false });
  });

  it("tells the user while the run stream is reconnecting", () => {
    useStore.setState({ summary: emptySummary(), reconnecting: false });
    const { rerender } = render(<PlaybackBar />);
    expect(screen.queryByText(/reconnecting/)).toBeNull();
    useStore.setState({ reconnecting: true });
    rerender(<PlaybackBar />);
    expect(screen.getByText(/reconnecting/)).toBeTruthy();
    useStore.setState({ summary: null }); // dropped before the first summary arrived
    rerender(<PlaybackBar />);
    expect(screen.getByText(/reconnecting/)).toBeTruthy();
  });

  it("leaves Space to what it presses, and plays with it otherwise", () => {
    const ticks = [0, 1].map((tick) => ({ tick, logical_time: null, duration_ns: 1, rel_end_ns: null, invocations: [] }));
    useStore.setState({ summary: { ...emptySummary(), state: "completed", ticks }, cursor: { mode: "paused", pos: 0, speed: 4 } });
    render(<><PlaybackBar /><button><b>In it</b></button><details><summary>More</summary></details><a href="#x">Link</a><p>Text</p></>);
    for (const name of ["In it", "More", "Link"]) {
      expect(fireEvent.keyDown(screen.getByText(name), { key: " " }), name).toBe(true);
      expect(useStore.getState().cursor.mode, name).toBe("paused");
    }
    // The arrows still step from there.
    fireEvent.keyDown(screen.getByText("In it"), { key: "ArrowRight" });
    expect(useStore.getState().cursor.pos).toBe(1);
    expect(fireEvent.keyDown(screen.getByText("Text"), { key: " " })).toBe(false);
    expect(useStore.getState().cursor.mode).toBe("playing");
  });
});

import { cleanup, render, screen } from "@testing-library/react";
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
});

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { emptySummary, useStore } from "../state/store";
import { TimelinePanel } from "./TimelinePanel";

const panelProps = {
  api: { updateParameters: vi.fn() },
  params: {},
} as unknown as IDockviewPanelProps<{ window: number; source: "logs" | "profile" }>;

describe("TimelinePanel", () => {
  const { createObjectURL, revokeObjectURL } = URL;

  beforeEach(() => {
    useStore.setState({ runId: "r1", summary: { ...emptySummary(), has_timings: true } });
    URL.createObjectURL = vi.fn(() => "blob:profile");
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  it("downloads the timing profile through the API, which sends the token", async () => {
    const file = new Blob(["{}"], { type: "application/json" });
    const timingsFile = vi.spyOn(api, "timingsFile").mockResolvedValue(file);
    const saved: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ href: this.href, download: this.download });
    });
    render(<TimelinePanel {...panelProps} />);
    expect(screen.queryByRole("link", { name: /profile/ })).toBeNull(); // a plain link sends no token
    fireEvent.click(screen.getByRole("button", { name: /profile/ }));
    await waitFor(() => expect(saved).toEqual([{ href: "blob:profile", download: "r1-timings.json" }]));
    expect(timingsFile).toHaveBeenCalledWith("r1");
    expect(URL.createObjectURL).toHaveBeenCalledWith(file);
  });
});

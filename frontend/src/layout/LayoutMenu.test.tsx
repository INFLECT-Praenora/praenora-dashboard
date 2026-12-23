import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DockviewApi } from "dockview-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { LayoutMenu } from "./LayoutMenu";

const doc = { grid: { root: { type: "branch", data: [] }, width: 1, height: 1, orientation: "HORIZONTAL" }, panels: {} };
const enlarged = { ...doc, grid: { ...doc.grid, maximizedNode: { location: [0] } } };

function dockOf() {
  return { toJSON: vi.fn(() => enlarged), fromJSON: vi.fn(), addPanel: vi.fn() };
}
let dock: ReturnType<typeof dockOf>;

beforeEach(() => {
  dock = dockOf();
  vi.spyOn(api, "layouts").mockResolvedValue([{ name: "mine", updated_at: "t" }]);
  vi.spyOn(api, "layout").mockResolvedValue({ name: "mine", layout: enlarged } as never);
  render(<LayoutMenu dock={dock as unknown as DockviewApi} />);
  fireEvent.click(screen.getByText("Layout ▾"));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the layout menu", () => {
  it("saves and opens layouts with every panel in its place, whichever is enlarged", async () => {
    const save = vi.spyOn(api, "saveLayout").mockResolvedValue(undefined as never);
    fireEvent.change(screen.getByPlaceholderText("layout name"), { target: { value: "new" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith("new", doc));
    fireEvent.click(await screen.findByText("mine"));
    await waitFor(() => expect(dock.fromJSON).toHaveBeenCalledExactlyOnceWith(doc));
  });

  it("adds a Plot panel with room for the settings beside the plot", () => {
    fireEvent.click(screen.getByRole("button", { name: "Plot" }));
    const { floating } = dock.addPanel.mock.calls[0][0];
    expect(floating.width).toBeGreaterThanOrEqual(720 + 20);
    fireEvent.click(screen.getByRole("button", { name: "Logs" }));
    expect(dock.addPanel.mock.calls[1][0].floating).toEqual({ width: 520, height: 360 });
  });
});

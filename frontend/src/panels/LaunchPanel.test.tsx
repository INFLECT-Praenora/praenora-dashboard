import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { Workspace } from "../api/types";
import { useStore } from "../state/store";
import { LaunchPanel } from "./LaunchPanel";

const workspace: Workspace = {
  id: "w",
  name: "prototype",
  root: "/work/workflow",
  module_paths: ["../modules"],
  provider_paths: [],
  catalog_paths: [],
  run_cwd: "run",
};

beforeEach(() => {
  useStore.setState({ runtimes: [], workspaces: [] });
  vi.spyOn(api, "runtimes").mockResolvedValue([]);
  vi.spyOn(api, "workspaces").mockResolvedValue([workspace]);
  vi.spyOn(api, "configs").mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const startIn = () => screen.getByRole("combobox", { name: /Start runs in/ });

describe("LaunchPanel", () => {
  it("adds a workspace whose runs start in their configuration's directory", async () => {
    const create = vi.spyOn(api, "createWorkspace").mockResolvedValue({ ...workspace, id: "n" });
    render(<LaunchPanel />);
    fireEvent.click(screen.getByRole("button", { name: "New…" }));
    expect((startIn() as HTMLSelectElement).value).toBe("run");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "proto" } });
    fireEvent.change(screen.getByRole("textbox", { name: /^Root directory/ }), { target: { value: "/work/workflow" } });
    fireEvent.change(startIn(), { target: { value: "config" } });
    expect(screen.getByText(/must be able to write/)).toBeTruthy();
    expect(screen.getByText(/written for runtimes before v0\.4\.0/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add workspace" }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: "proto",
        root: "/work/workflow",
        module_paths: [],
        provider_paths: [],
        catalog_paths: [],
        run_cwd: "config",
      }),
    );
  });

  it("edits the selected workspace, keeping what is not changed", async () => {
    const update = vi.spyOn(api, "updateWorkspace").mockResolvedValue({ ...workspace, run_cwd: "config" });
    render(<LaunchPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit…" }));
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("prototype");
    fireEvent.change(startIn(), { target: { value: "config" } });
    fireEvent.click(screen.getByRole("button", { name: "Save workspace" }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith("w", {
        name: "prototype",
        root: "/work/workflow",
        module_paths: ["../modules"],
        provider_paths: [],
        catalog_paths: [],
        run_cwd: "config",
      }),
    );
  });

  it("says where the selected workspace's runs start", async () => {
    vi.mocked(api.workspaces).mockResolvedValue([{ ...workspace, run_cwd: "config" }]);
    render(<LaunchPanel />);
    expect(await screen.findByText(/Runs start in the configuration's directory/)).toBeTruthy();
  });
});

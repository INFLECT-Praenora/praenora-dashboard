import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { ReleaseView, RuntimeEntry, Workspace } from "../api/types";
import { useStore } from "../state/store";
import { RuntimesPanel } from "./RuntimesPanel";

const release: ReleaseView = {
  version: "0.3.0",
  published_at: "2026-12-15T14:23:15Z",
  prerelease: false,
  asset: { name: "praenora-runtime-0.3.0-linux-x86_64-gcc13-release.tar.xz", size: 90e6 },
  examples: { name: "praenora-examples-0.3.0-linux-x86_64-gcc13-release.tar.xz", size: 0.1e6 },
  installed: false,
};

const root = "/data/runtimes/releases/0.3.0/linux-x86_64";
const runtime: RuntimeEntry = {
  id: "release-0.3.0-linux-x86_64",
  name: "praenora 0.3.0",
  kind: "release",
  binary: `${root}/bin/praenora`,
  root,
  status: "ok",
  label: "0.3.0 · release",
  examples: `${root}/share/praenora/examples/workflows`,
};

const examplesWorkspace: Workspace = {
  id: "w",
  name: "praenora 0.3.0 examples",
  root: `${root}/share/praenora/examples/workflows`,
  module_paths: [],
  provider_paths: [],
  catalog_paths: [],
  run_cwd: "run",
};

beforeEach(() => {
  useStore.setState({ runtimes: [], workspaces: [] });
  vi.spyOn(api, "runtimes").mockResolvedValue([]);
  vi.spyOn(api, "workspaces").mockResolvedValue([]);
  vi.spyOn(api, "releases").mockResolvedValue({ platform: "linux-x86_64", releases: [release] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RuntimesPanel", () => {
  it("lists a release's examples archive and installs it with the runtime unless told not to", async () => {
    const install = vi.spyOn(api, "installRelease").mockResolvedValue(runtime);
    render(<RuntimesPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Check GitHub" }));
    expect(await screen.findByText(/praenora-examples-0\.3\.0-linux-x86_64/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    await waitFor(() => expect(install).toHaveBeenCalledWith("0.3.0", true));
    fireEvent.click(screen.getByRole("checkbox", { name: /with examples/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Install" }));
    await waitFor(() => expect(install).toHaveBeenLastCalledWith("0.3.0", false));
  });

  it("adds a runtime's examples as a workspace, once", async () => {
    vi.spyOn(api, "runtimes").mockResolvedValue([runtime]);
    const create = vi.spyOn(api, "createWorkspace").mockResolvedValue(examplesWorkspace);
    render(<RuntimesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Add examples workspace" }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: "praenora 0.3.0 examples",
        root: runtime.examples,
        module_paths: [],
        provider_paths: [],
        catalog_paths: [],
      }),
    );
    vi.mocked(api.workspaces).mockResolvedValue([examplesWorkspace]);
    await useStore.getState().refreshWorkspaces();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Add examples workspace" })).toBeNull());
  });
});

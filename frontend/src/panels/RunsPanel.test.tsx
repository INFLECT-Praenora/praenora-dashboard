import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { RunRecord } from "../api/types";
import { useStore } from "../state/store";
import { RunsPanel } from "./RunsPanel";

const run = (id: string, cwd: string | null): RunRecord => ({
  id,
  name: id,
  source: "dashboard",
  config: "workflow.yaml",
  overrides: { trace_messages: true, trace_timings: true },
  state: "completed",
  created_at: "2026-12-17T10:00:00Z",
  dir: `/data/runs/${id}`,
  cwd,
  live: false,
});

beforeEach(() => {
  const runs = [run("in-config", "/work/workflow"), run("in-run", "/data/runs/in-run"), run("older", null)];
  useStore.setState({ runs });
  vi.spyOn(api, "runs").mockResolvedValue(runs);
  vi.spyOn(api, "attachments").mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RunsPanel", () => {
  it("shows where a run started when that was not its run directory", async () => {
    render(<RunsPanel />);
    expect(await screen.findAllByText(/started in/)).toHaveLength(1);
    expect(screen.getByText("started in /work/workflow")).toBeTruthy();
  });

  it("says which files of an imported run are not read", async () => {
    const runs = [{ ...run("linked", null), linked_outside: ["out"] }, { ...run("whole", null), linked_outside: [] }];
    vi.spyOn(api, "runs").mockResolvedValue(runs);
    useStore.setState({ runs });
    render(<RunsPanel />);
    expect(await screen.findAllByText(/not read/)).toHaveLength(1);
    expect(screen.getByText("not read: out (a link to outside the run's directory)")).toBeTruthy();
  });
});

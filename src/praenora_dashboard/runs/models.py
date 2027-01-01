"""Run records and where a run's files lie."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from praenora_dashboard.paths import PathNotAllowed, confine

RunSource = Literal["dashboard", "imported", "attached"]


@dataclass(frozen=True)
class RunPaths:
    """The files of one run. A dashboard run keeps them all under `root`."""

    root: Path
    log: Path
    status: Path
    out: Path

    @classmethod
    def for_dir(cls, root: Path) -> RunPaths:
        return cls(root=root, log=root / "run.log", status=root / "status.json", out=root / "out")

    def confined(self, path: Path) -> Path:
        """`path`, resolved, if it lies in the run's directory: a link must not lead a reader out
        of the directories an operator registered. An imported run's directory holds its log."""
        try:
            return confine(path, [self.log.parent])
        except PathNotAllowed:
            raise PathNotAllowed(
                f"{path} is a link to outside the run's directory: the dashboard does not read it"
            ) from None

    def holds(self, path: Path) -> bool:
        """Whether `path` is a file in the run's directory that can be read."""
        return os.path.isfile(path) and os.access(path, os.R_OK) and self._inside(path)

    def _inside(self, path: Path) -> bool:
        try:
            self.confined(path)
        except (OSError, RuntimeError):  # RuntimeError: a loop of links
            return False
        return True

    def linked_outside(self) -> list[str]:
        """What of the run exists outside its directory, by links, and so is not read: the paths
        in it, without those below another of them."""
        files = [self.log, self.status, self.out, self.record, self.trace.parent, self.trace]
        files += [self.timings, self.outputs, *self.output_files()]
        if self.root == self.log.parent:  # the graph of an imported run is the dashboard's copy
            files.append(self.graph)
        found: list[Path] = []
        for file in files:  # directories come before what they hold: only links lead out of them
            leads_out = os.path.islink(file) and os.path.exists(file) and not self._inside(file)
            if leads_out and not any(file.is_relative_to(other) for other in found):
                found.append(file)
        return [file.relative_to(self.log.parent).as_posix() for file in found]

    def output_files(self) -> list[Path]:
        """The recorded outputs, if their directory can be listed."""
        try:
            return sorted(self.outputs.glob("*.jsonl"))
        except OSError:
            return []

    @property
    def trace(self) -> Path:
        return self.out / "trace" / "messages.jsonl"

    @property
    def timings(self) -> Path:
        return self.out / "trace" / "timings.json"

    @property
    def record(self) -> Path:
        return self.out / "run-record.json"

    @property
    def outputs(self) -> Path:
        return self.out / "outputs"

    @property
    def status_history(self) -> Path:
        return self.root / "status-history.jsonl"

    @property
    def graph(self) -> Path:
        return self.root / "graph.json"

    @property
    def stdout(self) -> Path:
        return self.root / "stdout.json"

    @property
    def stderr(self) -> Path:
        return self.root / "stderr.txt"


class RunOverrides(BaseModel):
    ticks: int | None = Field(default=None, ge=0, le=2**53 - 1)
    seed: int | None = Field(default=None, ge=0, le=2**53 - 1)
    isolation: Literal["in-process", "process"] | None = None
    trace_messages: bool = True
    trace_timings: bool = True


class RunRecord(BaseModel):
    id: str
    name: str
    source: RunSource = "dashboard"
    runtime_id: str | None = None
    workspace_id: str | None = None
    config: str | None = None
    overrides: RunOverrides = Field(default_factory=RunOverrides)
    state: str = "created"
    created_at: str
    started_at: str | None = None
    finished_at: str | None = None
    exit_code: int | None = None
    fingerprint: str | None = None
    workflow: dict[str, Any] | None = None
    error: dict[str, Any] | None = None
    dir: str
    cwd: str | None = None  # the directory a dashboard run started in
    log_path: str | None = None
    status_path: str | None = None
    out_path: str | None = None

    def paths(self) -> RunPaths:
        root = Path(self.dir)
        default = RunPaths.for_dir(root)
        return RunPaths(
            root=root,
            log=Path(self.log_path) if self.log_path else default.log,
            status=Path(self.status_path) if self.status_path else default.status,
            out=Path(self.out_path) if self.out_path else default.out,
        )

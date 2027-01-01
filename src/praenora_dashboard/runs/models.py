"""Run records and where a run's files lie."""

from __future__ import annotations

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
        return confine(path, [self.log.parent])

    def holds(self, path: Path) -> bool:
        """Whether `path` exists in the run's directory."""
        try:
            return self.confined(path).exists()
        except (PathNotAllowed, OSError, RuntimeError):  # RuntimeError: a loop of links
            return False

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

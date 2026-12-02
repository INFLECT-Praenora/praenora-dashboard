"""Status snapshots (`kind: status-snapshot`, format 0.1.0)."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict


class _Open(BaseModel):
    model_config = ConfigDict(extra="allow")


class WorkflowStatus(_Open):
    name: str | None = None
    version: str | None = None
    fingerprint: str | None = None
    state: str
    health: str | None = None
    started_at: str | None = None
    uptime_ns: int | None = None
    ticks_completed: int = 0
    current_tick: int | None = None
    logical_time: float | None = None
    last_tick_duration_ns: int | None = None
    last_error: dict[str, Any] | None = None
    timings: dict[str, Any] | None = None


class StepStatus(_Open):
    step: str
    module_name: str | None = None
    module_version: str | None = None
    state: str | None = None
    invocations: int = 0
    succeeded: int = 0
    failed: int = 0
    timed_out: int = 0
    cancelled: int = 0
    last_duration_ns: int | None = None
    total_duration_ns: int | None = None
    min_duration_ns: int | None = None
    max_duration_ns: int | None = None
    mean_duration_ns: float | None = None
    last_error: dict[str, Any] | None = None
    timings: dict[str, Any] | None = None


class StatusSnapshot(_Open):
    kind: str = "status-snapshot"
    format_version: str | None = None
    generated_at: str | None = None
    runtime_version: str | None = None
    pid: int | None = None
    workflow: WorkflowStatus
    steps: list[StepStatus] = []


def parse_status(doc: dict[str, Any]) -> StatusSnapshot:
    return StatusSnapshot.model_validate(doc)

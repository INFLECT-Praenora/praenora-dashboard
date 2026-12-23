"""Normalized run events: what ingestion produces, the timeline consumes and clients receive.

Instants from the runtime are absolute (`end_ns`, nanoseconds since the Unix epoch); the
timeline fills `rel_end_ns` (nanoseconds since the run's first record) before publishing,
because absolute nanoseconds do not fit a JavaScript number exactly.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field

EVENT_MODEL_VERSION = 1

RunState = Literal[
    "created", "starting", "ready", "running", "stopping", "completed", "stopped", "failed"
]


class LogRecord(BaseModel):
    idx: int
    timestamp: str
    level: str
    severity: int
    logger: str
    body: str
    attributes: dict[str, Any] = Field(default_factory=dict)

    @property
    def event(self) -> str | None:
        value = self.attributes.get("event")
        return value if isinstance(value, str) else None

    @property
    def tick(self) -> int | None:
        value = self.attributes.get("tick")
        return value if isinstance(value, int) else None

    @property
    def step(self) -> str | None:
        value = self.attributes.get("step")
        return value if isinstance(value, str) else None


class TraceIndexEntry(BaseModel):
    """Where one record of `trace/messages.jsonl` lies, and what it is about. The fields after
    `source` stay on the server (`exclude`)."""

    idx: int
    offset: int
    length: int
    tick: int | None
    step: str | None
    direction: Literal["in", "out"] | None = None
    port: str | None = None
    phase: str | None = None
    type: str | None = None
    source: str | None = None
    type_version: str | None = Field(default=None, exclude=True)
    message_id: str | None = Field(default=None, exclude=True)
    # The envelope's own tick: a delayed connection delivers it at a later one.
    message_tick: int | None = Field(default=None, exclude=True)
    logical_time: float | None = Field(default=None, exclude=True)
    # The recorded output it lies in, relative to the output directory; None for the trace.
    file: str | None = Field(default=None, exclude=True)

    @property
    def stream_tick(self) -> int | None:
        """The tick its message is of, in its source's stream."""
        return self.tick if self.message_tick is None else self.message_tick


class RunStateEvent(BaseModel):
    kind: Literal["run.state"] = "run.state"
    state: RunState
    at: str | None = None
    error: dict[str, Any] | None = None


class StepReadyEvent(BaseModel):
    kind: Literal["step.ready"] = "step.ready"
    step: str
    module: str | None = None
    at: str | None = None


class InvocationEvent(BaseModel):
    kind: Literal["invocation"] = "invocation"
    tick: int
    step: str
    module: str | None = None
    duration_ns: int
    end_ns: int
    rel_end_ns: int | None = None


class TickEvent(BaseModel):
    kind: Literal["tick"] = "tick"
    tick: int
    logical_time: float | None = None
    duration_ns: int
    end_ns: int
    rel_end_ns: int | None = None


class LogEvent(BaseModel):
    kind: Literal["log"] = "log"
    record: LogRecord


class StatusEvent(BaseModel):
    kind: Literal["status"] = "status"
    snapshot: dict[str, Any]


class MessageEvent(BaseModel):
    kind: Literal["message"] = "message"
    entry: TraceIndexEntry


class ActiveEvent(BaseModel):
    """What the run is doing now, as far as the events tell."""

    kind: Literal["active"] = "active"
    phase: Literal["idle", "starting", "tick", "outputs", "finished"]
    tick: int | None = None
    step: str | None = None


class TimingsEvent(BaseModel):
    """The timing profile became available (its spans are fetched separately)."""

    kind: Literal["timings"] = "timings"
    spans: int


Event = Annotated[
    RunStateEvent
    | StepReadyEvent
    | InvocationEvent
    | TickEvent
    | LogEvent
    | StatusEvent
    | MessageEvent
    | ActiveEvent
    | TimingsEvent,
    Field(discriminator="kind"),
]

"""A run as a tick-indexed timeline, built from events, for live views and replay alike."""

from __future__ import annotations

import contextlib
import json
from bisect import bisect_left
from dataclasses import dataclass, field
from typing import Any

from praenora_dashboard.runs.events import (
    ActiveEvent,
    InvocationEvent,
    LogEvent,
    LogRecord,
    MessageEvent,
    RunStateEvent,
    StatusEvent,
    StepReadyEvent,
    TickEvent,
    TimingsEvent,
    TraceIndexEntry,
)
from praenora_dashboard.runs.ingest.logs import events_from_log, parse_log_line, parse_ts_ns
from praenora_dashboard.runs.ingest.messages import read_outputs
from praenora_dashboard.runs.ingest.timings import parse_timings
from praenora_dashboard.runs.ingest.trace import TraceReader
from praenora_dashboard.runs.models import RunPaths

FINISHED = {"completed", "stopped", "failed"}
LEVELS = {"trace": 1, "debug": 5, "info": 9, "warn": 13, "error": 17, "critical": 21}


def infer_active(
    schedule: list[str], ready_count: int, last: object, current: ActiveEvent
) -> ActiveEvent:
    """What runs next, given the last event. The schedule runs one step at a time."""
    first = schedule[0] if schedule else None
    if isinstance(last, RunStateEvent):
        if last.state == "starting":
            return ActiveEvent(phase="starting", step=first)
        if last.state == "failed":  # keep where it failed
            return ActiveEvent(phase="finished", tick=current.tick, step=current.step)
        if last.state in FINISHED:  # the last completed tick
            tick = current.tick
            if current.phase == "tick" and tick is not None:
                tick = tick - 1 if tick > 0 else None
            return ActiveEvent(phase="finished", tick=tick)
    elif isinstance(last, StepReadyEvent):
        if ready_count < len(schedule):
            return ActiveEvent(phase="starting", step=schedule[ready_count])
        return ActiveEvent(phase="tick", tick=0, step=first)
    elif isinstance(last, InvocationEvent):
        index = schedule.index(last.step) if last.step in schedule else len(schedule) - 1
        if index + 1 < len(schedule):
            return ActiveEvent(phase="tick", tick=last.tick, step=schedule[index + 1])
        return ActiveEvent(phase="outputs", tick=last.tick)
    elif isinstance(last, TickEvent):
        return ActiveEvent(phase="tick", tick=last.tick + 1, step=first)
    return current


@dataclass
class _Invocation:
    step: str
    module: str | None
    duration_ns: int
    rel_end_ns: int


@dataclass
class _Tick:
    tick: int
    logical_time: float | None = None
    duration_ns: int | None = None
    rel_end_ns: int | None = None
    invocations: list[_Invocation] = field(default_factory=list)


@dataclass
class _StepStats:
    module: str | None = None
    count: int = 0
    total_ns: int = 0
    min_ns: int | None = None
    max_ns: int | None = None


class RunTimeline:
    def __init__(self, schedule: list[str]) -> None:
        self.schedule = list(schedule)
        self.state = "created"
        self.started_at: str | None = None
        self.finished_at: str | None = None
        self.error: dict[str, Any] | None = None
        self.origin_ns: int | None = None
        self.ticks: dict[int, _Tick] = {}
        self.steps: dict[str, _StepStats] = {s: _StepStats() for s in self.schedule}
        self.records: list[LogRecord] = []
        self.entries: list[TraceIndexEntry] = []
        # The entries of each source's messages, an envelope once: the trace repeats it for every
        # step that receives it.
        self.streams: dict[str, list[int]] = {}
        self._message_ids: set[str] = set()
        self.status: dict[str, Any] | None = None
        self.ready: set[str] = set()
        self.active = ActiveEvent(phase="idle")
        self.timing_spans = 0

    # -- applying events -------------------------------------------------------------------

    def _rel(self, end_ns: int) -> int:
        if self.origin_ns is None:
            self.origin_ns = end_ns
        return end_ns - self.origin_ns

    def _tick(self, tick: int) -> _Tick:
        return self.ticks.setdefault(tick, _Tick(tick=tick))

    def _stream(self, entry: TraceIndexEntry) -> None:
        if entry.source is None:
            return
        key = entry.message_id or f"{entry.source}@{entry.stream_tick}"
        if key not in self._message_ids:
            self._message_ids.add(key)
            self.streams.setdefault(entry.source, []).append(entry.idx)

    def add_message_ticks(self) -> None:
        """Ticks known from messages only: a run directory without a log has no others."""
        for entry in self.entries:
            tick = entry.stream_tick
            if tick is not None:
                record = self._tick(tick)
                if record.logical_time is None:
                    record.logical_time = entry.logical_time

    def apply(self, event: object) -> list[object]:
        """Apply one event; return the events to publish (times made relative, activity)."""
        out: list[object] = [event]
        if isinstance(event, LogEvent):
            if self.origin_ns is None and event.record.timestamp:
                self.origin_ns = parse_ts_ns(event.record.timestamp)
            self.records.append(event.record)
        elif isinstance(event, RunStateEvent):
            self.state = event.state
            if event.state == "starting":
                self.started_at = self.started_at or event.at
            if event.state in FINISHED:
                self.finished_at = event.at
                self.error = event.error or self.error
        elif isinstance(event, StepReadyEvent):
            self.ready.add(event.step)
            if event.step not in self.schedule:
                self.schedule.append(event.step)
                self.steps[event.step] = _StepStats()
            self.steps[event.step].module = event.module
        elif isinstance(event, InvocationEvent):
            event = event.model_copy(update={"rel_end_ns": self._rel(event.end_ns)})
            out = [event]
            assert event.rel_end_ns is not None
            self._tick(event.tick).invocations.append(
                _Invocation(event.step, event.module, event.duration_ns, event.rel_end_ns)
            )
            stats = self.steps.setdefault(event.step, _StepStats())
            stats.module = event.module or stats.module
            stats.count += 1
            stats.total_ns += event.duration_ns
            stats.min_ns = (
                event.duration_ns if stats.min_ns is None else min(stats.min_ns, event.duration_ns)
            )
            stats.max_ns = max(stats.max_ns or 0, event.duration_ns)
            if self.state in ("starting", "ready", "created"):
                self.state = "running"
        elif isinstance(event, TickEvent):
            event = event.model_copy(update={"rel_end_ns": self._rel(event.end_ns)})
            out = [event]
            record = self._tick(event.tick)
            record.logical_time = event.logical_time
            record.duration_ns = event.duration_ns
            record.rel_end_ns = event.rel_end_ns
        elif isinstance(event, StatusEvent):
            self.status = event.snapshot
            state = (event.snapshot.get("workflow") or {}).get("state")
            if state and self.state not in FINISHED:
                self.state = state
        elif isinstance(event, MessageEvent):
            self.entries.append(event.entry)
            self._stream(event.entry)
        elif isinstance(event, TimingsEvent):
            self.timing_spans = event.spans
        active = infer_active(self.schedule, len(self.ready), event, self.active)
        if active != self.active:
            self.active = active
            out.append(active)
        return out

    # -- queries -----------------------------------------------------------------------------

    def to_summary(self) -> dict[str, Any]:
        return {
            "schedule": self.schedule,
            "state": self.state,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "error": self.error,
            "ticks": [
                {
                    "tick": t.tick,
                    "logical_time": t.logical_time,
                    "duration_ns": t.duration_ns,
                    "rel_end_ns": t.rel_end_ns,
                    "invocations": [i.__dict__ for i in t.invocations],
                }
                for t in sorted(self.ticks.values(), key=lambda t: t.tick)
            ],
            "steps": {name: s.__dict__ for name, s in self.steps.items()},
            "log_count": len(self.records),
            "message_count": len(self.entries),
            "has_timings": self.timing_spans > 0,
            "status": self.status,
            "active": self.active.model_dump(),
        }

    def logs(
        self,
        tick: int | None = None,
        level: str | None = None,
        step: str | None = None,
        offset: int = 0,
        limit: int = 500,
        tail: bool = False,
    ) -> tuple[int, list[LogRecord]]:
        """Matching records from `offset`, or the last `limit` of them with `tail`."""
        minimum = LEVELS.get(level or "trace", 0)
        matches = [
            r
            for r in self.records
            if r.severity >= minimum
            and (tick is None or r.tick == tick)
            and (step is None or r.step == step)
        ]
        if tail:
            offset = max(0, len(matches) - limit)
        return len(matches), matches[offset : offset + limit]

    def messages(self, tick: int | None = None, step: str | None = None) -> list[TraceIndexEntry]:
        return [
            e
            for e in self.entries
            if (tick is None or e.tick == tick) and (step is None or e.step == step)
        ]

    def message_streams(self, after: int = 0) -> dict[str, Any]:
        """Each source's messages from entry `after` on, and the entry to ask from next."""
        return streams_document(*self.stream_entries(after))

    def stream_entries(self, after: int = 0) -> tuple[int, list[list[TraceIndexEntry]]]:
        """What `streams_document` takes: quick to copy, on the event loop, even for long runs."""
        found = [
            [self.entries[i] for i in indexes[bisect_left(indexes, after) :]]
            for indexes in self.streams.values()
        ]
        return len(self.entries), [entries for entries in found if entries]


def streams_document(count: int, streams: list[list[TraceIndexEntry]]) -> dict[str, Any]:
    return {
        "next": count,
        "streams": [
            {
                "source": entries[0].source,
                "type": entries[0].type,
                "type_version": entries[0].type_version,
                "idx": [e.idx for e in entries],
                "ticks": [e.stream_tick for e in entries],
                "logical_times": [e.logical_time for e in entries],
                "bytes": [e.length for e in entries],
            }
            for entries in streams
        ],
    }


def read_schedule(paths: RunPaths) -> list[str]:
    try:
        return list(json.loads(paths.graph.read_text())["schedule"])
    except (FileNotFoundError, KeyError, json.JSONDecodeError):
        return []


def load_run_timeline(paths: RunPaths, schedule: list[str] | None = None) -> RunTimeline:
    """Build the timeline of a finished (or stopped-following) run from its files."""
    timeline = RunTimeline(schedule if schedule is not None else read_schedule(paths))
    if paths.holds(paths.log):
        with paths.log.open(encoding="utf-8", errors="replace") as fh:
            for line in fh:
                record = parse_log_line(line, len(timeline.records))
                if record is not None:
                    for event in events_from_log(record):
                        timeline.apply(event)
    if paths.holds(paths.trace):
        for entry in TraceReader(paths.trace).read_new():
            timeline.apply(MessageEvent(entry=entry))
    if not timeline.entries:
        for entry in read_outputs(paths):
            timeline.apply(MessageEvent(entry=entry))
    if not timeline.ticks:
        timeline.add_message_ticks()
    if paths.holds(paths.status):
        with contextlib.suppress(json.JSONDecodeError):
            timeline.apply(StatusEvent(snapshot=json.loads(paths.status.read_text())))
    if paths.holds(paths.timings):
        with contextlib.suppress(ValueError, OSError):  # a damaged profile must not hide the run
            spans = len(parse_timings(paths.timings.read_text()).spans)
            timeline.apply(TimingsEvent(spans=spans))
    return timeline

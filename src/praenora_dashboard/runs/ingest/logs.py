"""Parse the runtime's JSON log records (OpenTelemetry log data model, one object per line)."""

from __future__ import annotations

import json
from datetime import datetime
from typing import Any

from praenora_dashboard.runs.events import (
    InvocationEvent,
    LogEvent,
    LogRecord,
    RunStateEvent,
    StepReadyEvent,
    TickEvent,
)

PREFIX = "praenora."
RUN_STATES = {
    "run.started": "starting",
    "run.completed": "completed",
    "run.stopped": "stopped",
    "run.failed": "failed",
}


def normalize_attributes(attributes: dict[str, Any]) -> dict[str, Any]:
    """Strip the `praenora.` prefix the next release puts on every attribute key."""
    out: dict[str, Any] = {}
    for key, value in attributes.items():
        if key == "logger":
            continue
        out[key[len(PREFIX) :] if key.startswith(PREFIX) else key] = value
    return out


def parse_ts_ns(timestamp: str) -> int:
    """RFC 3339 UTC with up to nine fractional digits → nanoseconds since the epoch."""
    text = timestamp.rstrip("Z").replace("z", "")
    base, _, fraction = text.partition(".")
    seconds = int(datetime.fromisoformat(base + "+00:00").timestamp())
    nanos = int((fraction + "000000000")[:9]) if fraction else 0
    return seconds * 1_000_000_000 + nanos


def parse_log_line(line: str, idx: int) -> LogRecord | None:
    line = line.strip()
    if not line.startswith("{"):
        return None
    try:
        doc = json.loads(line)
    except json.JSONDecodeError:
        return None
    attributes = doc.get("attributes") or {}
    return LogRecord(
        idx=idx,
        timestamp=str(doc.get("timestamp", "")),
        level=str(doc.get("severity_text", "")).lower(),
        severity=int(doc.get("severity_number", 0)),
        logger=str(attributes.get("logger", "")),
        body=str(doc.get("body", "")),
        attributes=normalize_attributes(attributes),
    )


def events_from_log(record: LogRecord) -> list:
    events: list = [LogEvent(record=record)]
    event, attrs = record.event, record.attributes
    if event in RUN_STATES:
        error = {k: v for k, v in attrs.items() if k not in ("event", "run.fingerprint")}
        events.append(
            RunStateEvent(
                state=RUN_STATES[event],  # type: ignore[arg-type]
                at=record.timestamp,
                error=error or None if event == "run.failed" else None,
            )
        )
    elif event == "step.ready" and record.step:
        events.append(
            StepReadyEvent(step=record.step, module=attrs.get("module"), at=record.timestamp)
        )
    elif event == "invocation.completed" and record.step and record.tick is not None:
        events.append(
            InvocationEvent(
                tick=record.tick,
                step=record.step,
                module=attrs.get("module"),
                duration_ns=int(attrs.get("duration_ns", 0)),
                end_ns=parse_ts_ns(record.timestamp),
            )
        )
    elif event == "tick.completed" and record.tick is not None:
        events.append(
            TickEvent(
                tick=record.tick,
                logical_time=attrs.get("logical_time"),
                duration_ns=int(attrs.get("duration_ns", 0)),
                end_ns=parse_ts_ns(record.timestamp),
            )
        )
    return events

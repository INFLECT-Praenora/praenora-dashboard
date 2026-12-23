"""Read a run's messages: from the message trace or, for a run without one, from its recorded
outputs (`outputs/<name>.jsonl`, one envelope per line)."""

from __future__ import annotations

import json
import math
from collections.abc import Sequence
from typing import Any

from praenora_dashboard.runs.events import TraceIndexEntry
from praenora_dashboard.runs.ingest.trace import TraceReader, read_trace_record
from praenora_dashboard.runs.models import RunPaths

MAX_STRING = 1024
"""Longer strings (such as model texts in `data:` URIs) are cut in what `read_messages` serves."""
KEPT = 64
MAX_BYTES = 16 * 1024 * 1024
MAX_READ = 4 * MAX_BYTES


def output_record(envelope: dict[str, Any]) -> dict[str, Any]:
    """The trace record of a recorded output's envelope: what its step gave out."""
    step, _, port = str(envelope.get("source") or "").partition(".")
    return {
        "tick": envelope.get("tick"),
        "step": step or None,
        "direction": "out",
        "port": port or None,
        "envelope": envelope,
    }


def read_outputs(paths: RunPaths) -> list[TraceIndexEntry]:
    """Index the recorded outputs, in tick order. Files linked from outside the run's output
    directory are left out."""
    found: list[TraceIndexEntry] = []
    for path in sorted(paths.outputs.glob("*.jsonl")):
        if not paths.holds(path):
            continue
        name = f"{paths.outputs.name}/{path.name}"
        reader = TraceReader(path, output_record)
        found += [entry.model_copy(update={"file": name}) for entry in reader.read_new()]
    found.sort(key=lambda entry: -1 if entry.stream_tick is None else entry.stream_tick)
    return [entry.model_copy(update={"idx": i}) for i, entry in enumerate(found)]


def read_message(paths: RunPaths, entry: TraceIndexEntry) -> dict[str, Any]:
    """An entry's trace record, whichever file it lies in."""
    if entry.file is None:
        return read_trace_record(paths.confined(paths.trace), entry)
    return output_record(read_trace_record(paths.confined(paths.out / entry.file), entry))


def read_messages(
    paths: RunPaths,
    entries: Sequence[TraceIndexEntry],
    max_bytes: int = MAX_BYTES,
    max_read: int = MAX_READ,
) -> tuple[list[dict[str, Any]], int]:
    """The data of the first of `entries` that fit in `max_bytes`, from at most `max_read` bytes
    of files (one at least), and how many. A message that cannot be read has an `error`."""
    served: list[dict[str, Any]] = []
    size = read = 0
    for entry in entries:
        read += entry.length
        if served and read > max_read:
            break
        message: dict[str, Any] = {
            "idx": entry.idx,
            "tick": entry.stream_tick,
            "logical_time": entry.logical_time,
            "source": entry.source,
            "type": entry.type,
            "type_version": entry.type_version,
        }
        try:
            message |= _content(read_message(paths, entry))
            message["bytes"] = len(json.dumps(message))
        except (OSError, ValueError, AttributeError, RecursionError) as exc:
            failure = {"error": f"it cannot be read: {type(exc).__name__}", "bytes": 0}
            message |= {"data": None, "diagnostics": None, "cut": False, **failure}
        size += message["bytes"]
        if served and size > max_bytes:
            break
        served.append(message)
    return served, len(served)


def _content(record: dict[str, Any]) -> dict[str, Any]:
    envelope = record.get("envelope")
    data, data_cut = shorten(envelope.get("data") if isinstance(envelope, dict) else None)
    diagnostics, diagnostics_cut = shorten(record.get("diagnostics"))
    return {"data": data, "diagnostics": diagnostics, "cut": data_cut or diagnostics_cut}


def shorten(value: Any) -> tuple[Any, bool]:
    """`value` with its long strings cut, and whether any was. JSON has no NaN: it becomes null."""
    if isinstance(value, float) and not math.isfinite(value):
        return None, False
    if isinstance(value, str):
        if len(value) <= MAX_STRING:
            return value, False
        return f"{value[:KEPT]}… ({len(value)} characters)", True
    if isinstance(value, dict):
        pairs = {k: shorten(v) for k, v in value.items()}
        return {k: v for k, (v, _) in pairs.items()}, any(cut for _, cut in pairs.values())
    if isinstance(value, list):
        items = [shorten(v) for v in value]
        return [v for v, _ in items], any(cut for _, cut in items)
    return value, False

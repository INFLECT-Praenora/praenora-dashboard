"""Index the message trace (`trace/messages.jsonl`) incrementally, by byte offsets."""

from __future__ import annotations

import json
import math
from collections.abc import Callable
from pathlib import Path
from typing import Any

from praenora_dashboard.runs.events import TraceIndexEntry


class TraceReader:
    """Reads complete lines appended since the last call; a partial last line waits. `as_record`
    makes the trace record of a line of another kind (a recorded output's envelope)."""

    def __init__(
        self, path: Path, as_record: Callable[[dict[str, Any]], dict[str, Any]] | None = None
    ) -> None:
        self.path = path
        self.as_record = as_record
        self.offset = 0
        self.count = 0
        self.malformed = 0

    def read_new(self) -> list[TraceIndexEntry]:
        try:
            with self.path.open("rb") as fh:
                fh.seek(self.offset)
                data = fh.read()
        except OSError:
            return []
        end = data.rfind(b"\n")
        if end < 0:
            return []
        entries: list[TraceIndexEntry] = []
        pos = 0
        for raw in data[: end + 1].split(b"\n")[:-1]:
            length = len(raw) + 1
            try:
                record = json.loads(raw)
                if self.as_record is not None:
                    record = self.as_record(record)
                entry = index_entry(record, self.count, self.offset + pos, length)
            except (ValueError, TypeError, AttributeError):
                entry = None
            pos += length
            if entry is None:
                self.malformed += 1
                continue
            entries.append(entry)
            self.count += 1
        self.offset += end + 1
        return entries


def index_entry(record: dict[str, Any], idx: int, offset: int, length: int) -> TraceIndexEntry:
    envelope = record.get("envelope")
    envelope = envelope if isinstance(envelope, dict) else {}

    def known(key: str, *types: type) -> Any:
        """An envelope's field, when it is what it should be: a message is worth more than it."""
        value = envelope.get(key)
        if isinstance(value, float) and not math.isfinite(value):  # JSON, to clients, has no NaN
            return None
        return value if isinstance(value, types) and not isinstance(value, bool) else None

    return TraceIndexEntry(
        idx=idx,
        offset=offset,
        length=length,
        tick=record.get("tick"),
        step=record.get("step"),
        direction=record.get("direction"),
        port=record.get("port"),
        phase=record.get("phase"),
        type=envelope.get("type"),
        source=envelope.get("source"),
        type_version=known("type_version", str),
        message_id=known("id", str),
        message_tick=known("tick", int),
        logical_time=known("logical_time", int, float),
    )


def read_trace_record(path: Path, entry: TraceIndexEntry) -> dict[str, Any]:
    with path.open("rb") as fh:
        fh.seek(entry.offset)
        return json.loads(fh.read(entry.length))

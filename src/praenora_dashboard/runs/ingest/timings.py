"""The timing profile (`trace/timings.json`): Chrome trace events, possibly cut short."""

from __future__ import annotations

import json
from typing import Any

from pydantic import BaseModel, Field


class Track(BaseModel):
    pid: int
    tid: int
    name: str
    sort_index: int = 0
    process: str | None = None


class Span(BaseModel):
    name: str
    cat: str
    ts_us: float
    dur_us: float
    pid: int
    tid: int
    args: dict[str, Any] = Field(default_factory=dict)


class TimingProfile(BaseModel):
    tracks: list[Track] = []
    spans: list[Span] = []


def _load_events(text: str) -> list[dict[str, Any]]:
    text = text.strip()
    if not text:
        return []
    try:
        events = json.loads(text)
    except json.JSONDecodeError:
        events = _complete_prefix(text)
    return [e for e in events if isinstance(e, dict)] if isinstance(events, list) else []


def _complete_prefix(text: str) -> Any:
    """The events before the point where the profile was cut off (a run killed mid-write)."""
    end = len(text)
    for _ in range(64):
        end = text.rfind("}", 0, end)
        if end < 0:
            return []
        try:
            return json.loads(text[: end + 1] + "]")
        except json.JSONDecodeError:
            continue
    return []


def parse_timings(text: str) -> TimingProfile:
    tracks: dict[tuple[int, int], Track] = {}
    processes: dict[int, str] = {}
    spans: list[Span] = []
    for ev in _load_events(text):
        pid, tid = int(ev.get("pid", 0)), int(ev.get("tid", 0))
        args = ev.get("args") or {}
        if ev.get("ph") == "M":
            if ev.get("name") == "process_name":
                processes[pid] = str(args.get("name", ""))
            elif ev.get("name") == "thread_name":
                tracks.setdefault((pid, tid), Track(pid=pid, tid=tid, name=""))
                tracks[(pid, tid)].name = str(args.get("name", ""))
            elif ev.get("name") == "thread_sort_index":
                tracks.setdefault((pid, tid), Track(pid=pid, tid=tid, name=""))
                tracks[(pid, tid)].sort_index = int(args.get("sort_index", 0))
        elif ev.get("ph") == "X":
            spans.append(
                Span(
                    name=str(ev.get("name", "")),
                    cat=str(ev.get("cat", "")),
                    ts_us=float(ev.get("ts", 0.0)),
                    dur_us=float(ev.get("dur", 0.0)),
                    pid=pid,
                    tid=tid,
                    args=args,
                )
            )
    for (pid, _tid), track in tracks.items():
        track.process = processes.get(pid)
    ordered = sorted(tracks.values(), key=lambda t: (t.pid, t.sort_index, t.tid))
    return TimingProfile(tracks=ordered, spans=spans)

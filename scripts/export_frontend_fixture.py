"""Write the events a run publishes, and its final summary, for the frontend's mirror tests.

Usage:

    uv run python scripts/export_frontend_fixture.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from praenora_dashboard.runs.events import MessageEvent, StatusEvent
from praenora_dashboard.runs.ingest.logs import events_from_log, parse_log_line
from praenora_dashboard.runs.ingest.trace import TraceReader
from praenora_dashboard.runs.models import RunPaths
from praenora_dashboard.runs.timeline import RunTimeline, read_schedule

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "tests" / "fixtures" / "runs" / "v0.2.0-estimate-predict"
TARGET = ROOT / "frontend" / "src" / "state" / "__fixtures__" / "v0.2.0-events.json"


def build() -> dict:
    paths = RunPaths.for_dir(FIXTURE)
    timeline = RunTimeline(read_schedule(paths))
    published: list = []
    for line in paths.log.read_text().splitlines():
        record = parse_log_line(line, len(timeline.records))
        if record is not None:
            for event in events_from_log(record):
                published += timeline.apply(event)
    for entry in TraceReader(paths.trace).read_new():
        published += timeline.apply(MessageEvent(entry=entry))
    published += timeline.apply(StatusEvent(snapshot=json.loads(paths.status.read_text())))
    initial = RunTimeline(read_schedule(paths)).to_summary()
    return {
        "initial": initial,
        "events": [e.model_dump(mode="json") for e in published],
        "final": timeline.to_summary(),
    }


def render() -> str:
    return json.dumps(build(), indent=1, sort_keys=True) + "\n"


def main() -> int:
    TARGET.parent.mkdir(parents=True, exist_ok=True)
    TARGET.write_text(render())
    print(TARGET)
    return 0


if __name__ == "__main__":
    sys.exit(main())

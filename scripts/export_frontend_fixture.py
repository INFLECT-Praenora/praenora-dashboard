"""Write what the frontend's tests read: the events a run publishes with its final summary, and the
messages of a real and of a synthetic run (`scripts/make_demo_run.py`) as the API answers them.

Usage:

    uv run python -m scripts.export_frontend_fixture
"""

from __future__ import annotations

import json
import random
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

from praenora_dashboard.runs.events import MessageEvent, StatusEvent
from praenora_dashboard.runs.ingest.logs import events_from_log, parse_log_line
from praenora_dashboard.runs.ingest.messages import read_messages
from praenora_dashboard.runs.ingest.trace import TraceReader
from praenora_dashboard.runs.models import RunPaths
from praenora_dashboard.runs.timeline import RunTimeline, load_run_timeline, read_schedule
from scripts.make_demo_run import Demo, make

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "tests" / "fixtures" / "runs" / "v0.2.0-estimate-predict"
LATEST = ROOT / "tests" / "fixtures" / "runs" / "v0.4.0-estimate-predict"
CLIENT = ROOT / "frontend" / "src"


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


def messages(paths: RunPaths) -> str:
    """A run's streams and the data of their messages, a message per line."""
    timeline = load_run_timeline(paths)
    streams = timeline.message_streams()
    wanted = sorted(i for s in streams["streams"] for i in s["idx"])
    served, count = read_messages(paths, [timeline.entries[i] for i in wanted])
    assert count == len(wanted)
    lines = ",\n".join(json.dumps(m, sort_keys=True) for m in served)
    return f'{{"streams": {json.dumps(streams, sort_keys=True)},\n"messages": [\n{lines}\n]}}\n'


def demo_messages() -> str:
    demo = Demo(5, 10, 2, random.Random(3), series=["S01"], history=1, horizon=1)
    with tempfile.TemporaryDirectory() as directory:
        paths = RunPaths.for_dir(Path(directory))
        paths.trace.parent.mkdir(parents=True)
        with paths.trace.open("w") as fh:

            def write(record: dict) -> None:
                fh.write(json.dumps(record) + "\n")

            make(demo, write)
        return messages(paths)


FILES: dict[Path, Callable[[], str]] = {
    CLIENT / "state" / "__fixtures__" / "v0.2.0-events.json": lambda: (
        json.dumps(build(), indent=1, sort_keys=True) + "\n"
    ),
    CLIENT / "viz" / "__fixtures__" / "estimate-predict.json": lambda: messages(
        RunPaths.for_dir(LATEST)
    ),
    CLIENT / "viz" / "__fixtures__" / "synthetic.json": demo_messages,
}


def main() -> int:
    for target, render in FILES.items():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(render())
        print(target)
    return 0


if __name__ == "__main__":
    sys.exit(main())

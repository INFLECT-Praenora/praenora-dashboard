import json

import pytest

from praenora_dashboard.runs.events import (
    ActiveEvent,
    InvocationEvent,
    RunStateEvent,
    StepReadyEvent,
    TickEvent,
)
from praenora_dashboard.runs.models import RunPaths
from praenora_dashboard.runs.timeline import RunTimeline, infer_active, load_run_timeline
from tests.conftest import FIXTURE_NAMES, FIXTURES, WITHOUT_TIMINGS

SCHEDULE = ["estimate", "predict"]


def test_infer_active_sequence() -> None:
    inv = lambda t, s: InvocationEvent(tick=t, step=s, duration_ns=1, end_ns=1)  # noqa: E731
    steps = [
        (RunStateEvent(state="starting"), 0, ("starting", None, "estimate")),
        (StepReadyEvent(step="estimate"), 1, ("starting", None, "predict")),
        (StepReadyEvent(step="predict"), 2, ("tick", 0, "estimate")),
        (inv(0, "estimate"), 2, ("tick", 0, "predict")),
        (inv(0, "predict"), 2, ("outputs", 0, None)),
        (TickEvent(tick=0, duration_ns=1, end_ns=1), 2, ("tick", 1, "estimate")),
        (RunStateEvent(state="completed"), 2, ("finished", 0, None)),
    ]
    current = ActiveEvent(phase="idle")
    for event, ready, expected in steps:
        current = infer_active(SCHEDULE, ready, event, current)
        assert (current.phase, current.tick, current.step) == expected


def test_failed_run_keeps_failing_step() -> None:
    current = ActiveEvent(phase="tick", tick=4, step="predict")
    after = infer_active(SCHEDULE, 2, RunStateEvent(state="failed"), current)
    assert (after.phase, after.tick, after.step) == ("finished", 4, "predict")


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_timeline_from_fixture(name: str) -> None:
    timeline = load_run_timeline(RunPaths.for_dir(FIXTURES / name))
    summary = timeline.to_summary()
    assert summary["schedule"] == SCHEDULE
    assert summary["state"] == "completed"
    assert [t["tick"] for t in summary["ticks"]] == list(range(12))
    assert all([i["step"] for i in t["invocations"]] == SCHEDULE for t in summary["ticks"])
    status = json.loads((FIXTURES / name / "status.json").read_text())
    for step in status["steps"]:
        stats = summary["steps"][step["step"]]
        assert stats["count"] == step["invocations"]
        assert stats["total_ns"] == step["total_duration_ns"]
        assert stats["max_ns"] == step["max_duration_ns"]
    ends = [i["rel_end_ns"] for t in summary["ticks"] for i in t["invocations"]]
    assert ends == sorted(ends) and ends[0] > 0
    assert summary["message_count"] == len(
        (FIXTURES / name / "out" / "trace" / "messages.jsonl").read_text().splitlines()
    )
    assert summary["has_timings"] is (name not in WITHOUT_TIMINGS)
    assert summary["active"]["phase"] == "finished"
    assert summary["status"]["workflow"]["ticks_completed"] == 12


def test_timeline_queries() -> None:
    timeline = load_run_timeline(RunPaths.for_dir(FIXTURES / "v0.2.0-estimate-predict"))
    sources = {(m.direction, m.source) for m in timeline.messages(tick=0, step="estimate")}
    assert ("in", "inputs.observations") in sources
    total, records = timeline.logs(tick=3)
    assert total > 0 and all(r.tick == 3 for r in records)
    all_total, _ = timeline.logs()
    info_total, _ = timeline.logs(level="info")
    assert 0 < info_total < all_total
    _, page = timeline.logs(offset=10, limit=5)
    assert [r.idx for r in page] == [10, 11, 12, 13, 14]


def test_zero_duration_stays_the_minimum() -> None:
    timeline = RunTimeline(SCHEDULE)
    for tick, duration in enumerate([0, 5, 3]):
        timeline.apply(InvocationEvent(tick=tick, step="estimate", duration_ns=duration, end_ns=9))
    stats = timeline.to_summary()["steps"]["estimate"]
    assert (stats["min_ns"], stats["max_ns"]) == (0, 5)


def test_apply_publishes_relative_times_and_active() -> None:
    timeline = RunTimeline(SCHEDULE)
    from praenora_dashboard.runs.ingest.logs import events_from_log, parse_log_line

    lines = (FIXTURES / "v0.2.0-estimate-predict" / "run.log").read_text().splitlines()
    published = []
    for idx, line in enumerate(lines):
        record = parse_log_line(line, idx)
        assert record is not None
        for event in events_from_log(record):
            published += timeline.apply(event)
    invocations = [e for e in published if isinstance(e, InvocationEvent)]
    assert all(e.rel_end_ns is not None and e.rel_end_ns > 0 for e in invocations)
    actives = [e for e in published if isinstance(e, ActiveEvent)]
    assert actives[0].phase == "starting" and actives[-1].phase == "finished"
    assert len(actives) == len({(a.phase, a.tick, a.step) for a in actives})


def test_load_run_timeline_survives_an_unreadable_profile(tmp_path) -> None:
    paths = RunPaths.for_dir(tmp_path)
    paths.timings.parent.mkdir(parents=True)
    paths.timings.write_text("[[[ not a profile")
    timeline = load_run_timeline(paths)
    assert timeline.to_summary()["has_timings"] is False

import json
from pathlib import Path

import pytest

from praenora_dashboard.runs.events import (
    InvocationEvent,
    LogEvent,
    RunStateEvent,
    StepReadyEvent,
    TickEvent,
)
from praenora_dashboard.runs.ingest.logs import events_from_log, parse_log_line, parse_ts_ns
from praenora_dashboard.runs.ingest.status import parse_status
from praenora_dashboard.runs.ingest.timings import parse_timings
from praenora_dashboard.runs.ingest.trace import TraceReader, read_trace_record
from tests.conftest import FIXTURE_NAMES, FIXTURES, WITHOUT_TIMINGS


def fixture_events(name: str) -> list:
    events = []
    for idx, line in enumerate((FIXTURES / name / "run.log").read_text().splitlines()):
        record = parse_log_line(line, idx)
        assert record is not None
        events += events_from_log(record)
    return events


def test_parse_log_line_strips_praenora_prefix() -> None:
    line = (FIXTURES / "develop-estimate-predict" / "run.log").read_text().splitlines()[4]
    record = parse_log_line(line, 4)
    assert record is not None
    assert record.logger.startswith(("praenora.", "module."))
    assert not any(k.startswith("praenora.") for k in record.attributes)
    assert "logger" not in record.attributes


def test_parse_log_line_rejects_non_json() -> None:
    assert parse_log_line("2026-12-01T00:00:00Z INFO praenora.engine run started", 0) is None
    assert parse_log_line("", 0) is None


def test_parse_ts_ns_keeps_nanoseconds() -> None:
    assert parse_ts_ns("1970-01-01T00:00:01.000000123Z") == 1_000_000_123
    assert parse_ts_ns("2026-12-01T23:39:14.426516000Z") % 1_000_000_000 == 426_516_000


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_events_from_fixture_logs(name: str) -> None:
    events = fixture_events(name)
    invocations = [e for e in events if isinstance(e, InvocationEvent)]
    ticks = [e for e in events if isinstance(e, TickEvent)]
    assert len(invocations) == 24
    assert [t.tick for t in ticks] == list(range(12))
    assert {e.step for e in events if isinstance(e, StepReadyEvent)} == {"estimate", "predict"}
    assert [e.state for e in events if isinstance(e, RunStateEvent)] == ["starting", "completed"]
    assert all(i.duration_ns > 0 and i.end_ns > 0 for i in invocations)
    assert ticks[0].logical_time == 1.0
    assert sum(isinstance(e, LogEvent) for e in events) == 65


def test_fixtures_agree_on_invocation_order() -> None:
    orders = [
        [(e.tick, e.step) for e in fixture_events(n) if isinstance(e, InvocationEvent)]
        for n in FIXTURE_NAMES
    ]
    assert orders[0] == orders[1]


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_parse_status_fixture(name: str) -> None:
    snapshot = parse_status(json.loads((FIXTURES / name / "status.json").read_text()))
    assert snapshot.workflow.ticks_completed == 12
    assert snapshot.workflow.state == "completed"
    assert [s.step for s in snapshot.steps] == ["estimate", "predict"]
    assert snapshot.steps[0].invocations == 12
    if name not in WITHOUT_TIMINGS:
        assert snapshot.workflow.timings is not None
        assert snapshot.workflow.timings["tick_steps_ns"] > 0
    else:
        assert snapshot.workflow.timings is None


def test_trace_reader_waits_for_complete_lines(tmp_path: Path) -> None:
    src = (FIXTURES / "v0.2.0-estimate-predict" / "out" / "trace" / "messages.jsonl").read_bytes()
    first = src.split(b"\n")[0] + b"\n"
    path = tmp_path / "messages.jsonl"
    reader = TraceReader(path)
    assert reader.read_new() == []
    path.write_bytes(first[:40])
    assert reader.read_new() == []
    path.write_bytes(first)
    entries = reader.read_new()
    assert len(entries) == 1
    assert read_trace_record(path, entries[0]) == json.loads(first)
    assert reader.read_new() == []


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_trace_reader_indexes_fixture(name: str) -> None:
    path = FIXTURES / name / "out" / "trace" / "messages.jsonl"
    entries = TraceReader(path).read_new()
    messages = [e for e in entries if e.direction is not None]
    record = json.loads((FIXTURES / name / "out" / "run-record.json").read_text())
    with_envelope = [e for e in messages if e.type is not None]
    assert len(with_envelope) == record["execution"]["trace"]["messages"]
    first_in = next(e for e in messages if e.direction == "in")
    assert (first_in.tick, first_in.step, first_in.source) == (0, "estimate", "inputs.observations")
    assert [e.idx for e in entries] == list(range(len(entries)))


def test_parse_timings_fixture() -> None:
    text = (FIXTURES / "develop-estimate-predict" / "out" / "trace" / "timings.json").read_text()
    profile = parse_timings(text)
    assert sum(s.name == "invoke" for s in profile.spans) == 24
    assert {t.name for t in profile.tracks} >= {"praenora:run", "praenora:estimate"}
    run_span = next(s for s in profile.spans if s.name == "run")
    assert run_span.args["final_state"] == "completed"


def test_parse_timings_truncated() -> None:
    lines = (FIXTURES / "develop-estimate-predict" / "out" / "trace" / "timings.json").read_text()
    cut = "\n".join(lines.splitlines()[:40]) + "\n"
    profile = parse_timings(cut)
    assert len(profile.spans) > 0
    assert parse_timings("").spans == []


def test_line_tailer_keeps_unicode_line_separators_inside_records(tmp_path: Path) -> None:
    from praenora_dashboard.runs.tail import LineTailer

    log = tmp_path / "run.log"
    record = json.dumps({"body": "a\u2028b\u2029c\x85d"}, ensure_ascii=False)
    log.write_text(record + "\n" + record[:5], encoding="utf-8")
    tailer = LineTailer(log)
    assert tailer.read_lines() == [record]
    with log.open("a", encoding="utf-8") as fh:
        fh.write(record[5:] + "\n")
    assert tailer.read_lines() == [record]


def test_parse_timings_cut_inside_an_event_keeps_the_complete_events() -> None:
    text = (FIXTURES / "develop-estimate-predict" / "out" / "trace" / "timings.json").read_text()
    whole = parse_timings(text)
    cut = text[: text.rindex('"name"')]  # inside the last event
    profile = parse_timings(cut)
    assert 0 < len(profile.spans) <= len(whole.spans)

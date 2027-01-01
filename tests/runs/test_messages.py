"""Streams of messages: from the message trace, or from the recorded outputs without one."""

import json
import shutil
import sys
from pathlib import Path

import pytest

from praenora_dashboard.paths import PathNotAllowed
from praenora_dashboard.runs.events import MessageEvent, TraceIndexEntry
from praenora_dashboard.runs.ingest.messages import read_message, read_messages, read_outputs
from praenora_dashboard.runs.ingest.trace import TraceReader
from praenora_dashboard.runs.models import RunPaths
from praenora_dashboard.runs.timeline import RunTimeline, load_run_timeline
from tests.conftest import FIXTURE_NAMES, FIXTURES
from tests.runs.test_manager import Env, finish

SOURCES = ["estimate.state", "inputs.observations", "predict.predictions"]


def output_dir(tmp_path: Path, name: str = "v0.4.0-estimate-predict") -> Path:
    """A runtime output directory with its recorded outputs and run record only."""
    out = tmp_path / "recorded"
    shutil.copytree(FIXTURES / name / "out" / "outputs", out / "outputs")
    shutil.copy(FIXTURES / name / "out" / "run-record.json", out / "run-record.json")
    return out


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_a_stream_holds_each_envelope_once(name: str) -> None:
    timeline = load_run_timeline(RunPaths.for_dir(FIXTURES / name))
    doc = timeline.message_streams()
    assert doc["next"] == len(timeline.entries)
    streams = {s["source"]: s for s in doc["streams"]}
    assert sorted(streams) == SOURCES
    # The trace holds an envelope once per producer and per consumer, a delayed one a tick later.
    for stream in streams.values():
        assert stream["ticks"] == list(range(12))
        assert len(stream["idx"]) == len(stream["bytes"]) == len(stream["logical_times"]) == 12
    assert streams["predict.predictions"]["type"] == "pmp.prediction-set"
    assert streams["predict.predictions"]["type_version"] == "0.1.0"
    assert streams["predict.predictions"]["logical_times"][0] == 1.0


def test_streams_after_an_index_hold_only_the_later_entries() -> None:
    timeline = load_run_timeline(RunPaths.for_dir(FIXTURES / "v0.4.0-estimate-predict"))
    everything = timeline.message_streams()
    middle = everything["next"] // 2
    later = timeline.message_streams(after=middle)
    for stream in later["streams"]:
        whole = next(s for s in everything["streams"] if s["source"] == stream["source"])
        assert stream["idx"] == [i for i in whole["idx"] if i >= middle]
        assert stream["ticks"] == whole["ticks"][-len(stream["ticks"]) :]
    assert timeline.message_streams(after=everything["next"])["streams"] == []


def test_clients_get_index_entries_as_before() -> None:
    paths = RunPaths.for_dir(FIXTURES / "v0.4.0-estimate-predict")
    entry = TraceReader(paths.trace).read_new()[0]
    assert entry.message_id and entry.message_tick == 0
    assert set(MessageEvent(entry=entry).model_dump()["entry"]) == {
        "idx", "offset", "length", "tick", "step", "direction", "port", "phase", "type", "source",
    }  # fmt: skip


def test_without_a_trace_the_recorded_outputs_are_the_messages(tmp_path: Path) -> None:
    out = output_dir(tmp_path)
    paths = RunPaths(root=out, log=out / "run.log", status=out / "status.json", out=out)
    timeline = load_run_timeline(paths)
    streams = {s["source"]: s for s in timeline.message_streams()["streams"]}
    assert sorted(streams) == ["estimate.state", "predict.predictions"]
    assert [e.idx for e in timeline.entries] == list(range(len(timeline.entries)))
    ticks = timeline.to_summary()["ticks"]
    assert [t["tick"] for t in ticks] == list(range(12))
    assert ticks[0]["logical_time"] == 1.0 and ticks[0]["invocations"] == []
    first = timeline.entries[streams["predict.predictions"]["idx"][3]]
    assert (first.direction, first.step, first.port) == ("out", "predict", "predictions")
    record = read_message(paths, first)
    assert record["tick"] == 3 and record["step"] == "predict"
    assert record["envelope"]["source"] == "predict.predictions"
    assert record["envelope"]["tick"] == 3


def test_an_output_directory_with_a_trace_but_no_log_has_ticks(tmp_path: Path) -> None:
    out = tmp_path / "traced"
    shutil.copytree(FIXTURES / "v0.4.0-estimate-predict" / "out", out)
    paths = RunPaths(root=out, log=out / "run.log", status=out / "status.json", out=out)
    timeline = load_run_timeline(paths)
    assert sorted(timeline.ticks) == list(range(12))
    assert len(timeline.message_streams()["streams"]) == 3


def test_an_output_linked_from_elsewhere_is_not_read(tmp_path: Path) -> None:
    out = output_dir(tmp_path)
    secret = tmp_path / "secret.jsonl"
    shutil.move(out / "outputs" / "state.jsonl", secret)
    (out / "outputs" / "state.jsonl").symlink_to(secret)
    paths = RunPaths(root=out, log=out / "run.log", status=out / "status.json", out=out)
    assert {e.source for e in read_outputs(paths)} == {"predict.predictions"}


def test_an_output_that_cannot_be_read_does_not_hide_the_others(tmp_path: Path) -> None:
    out = output_dir(tmp_path)
    (out / "outputs" / "odd.jsonl").mkdir()
    (out / "outputs" / "loop.jsonl").symlink_to(out / "outputs" / "loop.jsonl")
    paths = RunPaths(root=out, log=out / "run.log", status=out / "status.json", out=out)
    assert {e.source for e in read_outputs(paths)} == {"estimate.state", "predict.predictions"}


@pytest.mark.parametrize("linked", ["out", "out/trace", "out/trace/messages.jsonl"])
def test_messages_linked_from_outside_the_run_are_not_read(tmp_path: Path, linked: str) -> None:
    run = tmp_path / "allowed" / "run"
    shutil.copytree(FIXTURES / "v0.4.0-estimate-predict", run)
    elsewhere = tmp_path / "elsewhere"
    shutil.move(run / linked, elsewhere)
    (run / linked).symlink_to(elsewhere)
    shutil.rmtree(run / "out" / "outputs", ignore_errors=linked != "out")
    paths = RunPaths.for_dir(run)
    assert load_run_timeline(paths).entries == []
    entry = TraceReader(paths.trace).read_new()[0]
    with pytest.raises(PathNotAllowed):
        read_message(paths, entry)


def test_a_linked_directory_can_be_imported(tmp_path: Path) -> None:
    env = Env(tmp_path)
    (tmp_path / "link").symlink_to(output_dir(tmp_path))
    record = env.store.import_dir(tmp_path / "link")
    assert len(env.manager.timeline(record.id).message_streams()["streams"]) == 2


def test_a_run_whose_files_are_linked_from_elsewhere_is_not_imported(tmp_path: Path) -> None:
    run = tmp_path / "run"
    run.mkdir()
    (run / "out").symlink_to(FIXTURES / "v0.4.0-estimate-predict" / "out")
    with pytest.raises(PathNotAllowed, match="out"):
        Env(tmp_path).store.import_dir(run)


@pytest.mark.parametrize(
    "linked", ["graph.json", "out/outputs/state.jsonl", "out/trace", "out/trace/timings.json"]
)
def test_an_import_refuses_every_file_linked_from_elsewhere(tmp_path: Path, linked: str) -> None:
    run = tmp_path / "run"
    shutil.copytree(FIXTURES / "v0.4.0-estimate-predict", run)
    shutil.move(run / linked, tmp_path / "elsewhere")
    (run / linked).symlink_to(tmp_path / "elsewhere")
    env = Env(tmp_path)
    with pytest.raises(PathNotAllowed, match=rf"\({linked}[,)]|\({linked}/"):
        env.store.import_dir(run)
    assert env.store.list() == []


def test_an_imported_output_directory_has_its_records_state(tmp_path: Path) -> None:
    env = Env(tmp_path)
    record = env.store.import_dir(output_dir(tmp_path))
    summary = env.manager.timeline(record.id).to_summary()
    assert summary["state"] == "completed"
    assert summary["started_at"] == record.started_at and summary["started_at"]
    assert summary["finished_at"] == record.finished_at and summary["finished_at"]


async def test_a_run_launched_without_a_trace_ends_with_its_outputs(
    fake_runtime, tmp_path: Path
) -> None:
    env = Env(tmp_path)
    request = await env.request(fake_runtime("v0.4.0-estimate-predict"), trace_messages=False)
    record = await env.manager.start(request)
    subscription, _ = env.manager.subscribe(record.id)
    kinds = [event["kind"] async for batch in subscription for event in batch]
    await finish(env, record.id)
    assert kinds.count("message") == 24  # the client learns of them before the stream ends
    timeline = env.manager.timeline(record.id)
    assert len(timeline.message_streams()["streams"]) == 2
    assert all(len(t.invocations) == 2 for t in timeline.ticks.values())


def test_read_messages_cuts_long_strings_and_stops_at_a_size(tmp_path: Path) -> None:
    paths = RunPaths.for_dir(tmp_path)
    paths.trace.parent.mkdir(parents=True)
    text = "m" * 5000
    lines = [
        {
            "tick": t,
            "step": "propose",
            "direction": "out",
            "port": "candidates",
            "diagnostics": {"evaluations": 7},
            "envelope": {
                "id": f"r:{t}:propose.candidates",
                "source": "propose.candidates",
                "type": "pmp.candidate-set",
                "tick": t,
                "logical_time": 1.0 + t,
                "data": {"candidates": [{"id": "a", "model": {"href": text}}], "n": [1.5] * 10},
            },
        }
        for t in range(4)
    ]
    paths.trace.write_text("".join(json.dumps(line) + "\n" for line in lines))
    entries = TraceReader(paths.trace).read_new()

    served, count = read_messages(paths, entries)
    assert count == 4
    first = served[0]
    assert (first["idx"], first["tick"], first["logical_time"]) == (0, 0, 1.0)
    assert (first["source"], first["type"]) == ("propose.candidates", "pmp.candidate-set")
    assert first["diagnostics"] == {"evaluations": 7}
    href = first["data"]["candidates"][0]["model"]["href"]
    assert href.startswith("mmm") and href.endswith("… (5000 characters)") and len(href) < 200
    assert first["cut"] is True and first["data"]["n"] == [1.5] * 10

    size = first["bytes"]
    assert size == len(json.dumps({k: v for k, v in first.items() if k != "bytes"})) < 1000
    assert read_messages(paths, entries, max_bytes=2 * size + 10)[1] == 2
    assert read_messages(paths, entries, max_bytes=1)[1] == 1  # always at least one


def write_trace(paths: RunPaths, *lines: str) -> list[TraceIndexEntry]:
    paths.trace.parent.mkdir(parents=True)
    paths.trace.write_text("".join(line + "\n" for line in lines))
    return TraceReader(paths.trace).read_new()


def line(data: str) -> str:
    return f'{{"tick": 0, "envelope": {{"source": "a.b", "tick": 0, "data": {data}}}}}'


def test_one_bad_message_does_not_spoil_the_others(tmp_path: Path) -> None:
    paths = RunPaths.for_dir(tmp_path)
    entries = write_trace(paths, line("[1, NaN, -Infinity]"), line("7"), line("8"))
    entries[1] = entries[1].model_copy(update={"length": 20})  # as if the file had changed
    served, count = read_messages(paths, entries)
    assert count == 3
    assert [m["data"] for m in served] == [[1, None, None], None, 8]
    assert [bool(m.get("error")) for m in served] == [False, True, False]
    json.dumps(served, allow_nan=False)


def test_a_message_nested_too_deep_does_not_spoil_the_others(tmp_path: Path) -> None:
    paths = RunPaths.for_dir(tmp_path)
    depth = sys.getrecursionlimit() + 100
    entries = write_trace(paths, line("8"), line("9"))
    text = paths.trace.read_text().splitlines()
    deep = line("[" * depth + "]" * depth)
    paths.trace.write_text(f"{deep}\n{text[1]}\n")
    shift = len(deep) - len(text[0])
    entries[0] = entries[0].model_copy(update={"length": len(deep) + 1})
    entries[1] = entries[1].model_copy(update={"offset": entries[1].offset + shift})
    served, count = read_messages(paths, entries)
    assert count == 2
    assert served[0]["data"] is None and served[0]["error"]
    assert served[1]["data"] == 9


def test_read_messages_stops_at_a_size_of_what_it_reads(tmp_path: Path) -> None:
    paths = RunPaths.for_dir(tmp_path)
    entries = write_trace(paths, *[line(f'"{"m" * 5000}"')] * 4)
    assert read_messages(paths, entries, max_read=11_000)[1] == 2


def test_odd_fields_of_an_envelope_do_not_hide_its_message(tmp_path: Path) -> None:
    envelope = {"source": "a.b", "id": 7, "type_version": 1, "tick": "x", "logical_time": "y"}
    paths = RunPaths.for_dir(tmp_path)
    [entry] = write_trace(paths, json.dumps({"tick": 3, "envelope": envelope}))
    assert (entry.source, entry.message_id, entry.type_version) == ("a.b", None, None)
    assert (entry.stream_tick, entry.logical_time) == (3, None)


def test_a_repeated_message_without_an_id_is_known_by_source_and_tick() -> None:
    paths = RunPaths.for_dir(FIXTURES / "v0.4.0-estimate-predict")
    timeline = RunTimeline([])
    for entry in TraceReader(paths.trace).read_new():
        timeline.apply(MessageEvent(entry=entry.model_copy(update={"message_id": None})))
    assert all(s["ticks"] == list(range(12)) for s in timeline.message_streams()["streams"])

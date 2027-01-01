"""The synthetic demo run: valid messages, importable, the same for the same seed."""

import json
import subprocess
import sys
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from tests.runs.test_manager import Env

ROOT = Path(__file__).parents[1]
SCHEMAS = ROOT / "tests" / "fixtures" / "message-types" / "v0.4.0"


def make(out: Path, *args: str) -> Path:
    script = ROOT / "scripts" / "make_demo_run.py"
    subprocess.run([sys.executable, str(script), str(out), *args], check=True, capture_output=True)
    return out


@pytest.fixture(scope="module")
def demo(tmp_path_factory) -> Path:
    return make(tmp_path_factory.mktemp("demo") / "run", "--ticks", "16", "--candidates", "10")


def trace(run: Path) -> list[dict]:
    path = run / "out" / "trace" / "messages.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()]


def test_every_message_matches_the_runtimes_schema(demo: Path) -> None:
    validators = {
        path.name.split("@")[0]: Draft202012Validator(json.loads(path.read_text())["schema"])
        for path in SCHEMAS.glob("*.json")
    }
    seen = set()
    envelopes = {r["envelope"]["id"]: r["envelope"] for r in trace(demo)}
    for envelope in envelopes.values():
        validators[envelope["type"]].validate(envelope["data"])
        seen.add(envelope["type"])
    assert seen == set(validators) - {"example.state-estimate"}


def test_every_message_says_it_is_synthetic(demo: Path) -> None:
    assert all(r["envelope"]["data"]["x-synthetic"] is True for r in trace(demo))


def test_it_has_what_no_module_gives_yet(demo: Path) -> None:
    by_source: dict[str, list[dict]] = {}
    for record in trace(demo):
        if record["direction"] == "out" or record["envelope"]["source"].startswith("inputs."):
            by_source.setdefault(record["envelope"]["source"], []).append(record["envelope"])
    survivors = [c for e in by_source["curate.survivors"] for c in e["data"]["candidates"]]
    assert {c["status"] for c in survivors} == {"active", "rejected"}
    drawn = by_source["predict.predictions"][-1]["data"]["predictions"]
    assert len({(p["x-candidate"], p["draw"]) for p in drawn}) >= 10
    summary = by_source["predict.summary"][-1]["data"]["predictions"]
    assert {p["quantile"] for p in summary} == {0.05, 0.25, 0.5, 0.75, 0.95}
    rows = [o for e in by_source["inputs.observations"] for o in e["data"]["observations"]]
    assert any(o.get("censoring") == "left" for o in rows) and any(o.get("missing") for o in rows)
    assert by_source["assess.assessment"][-1]["data"]["scores"]


def test_it_can_be_imported(demo: Path, tmp_path: Path) -> None:
    env = Env(tmp_path)
    record = env.store.import_dir(demo)
    assert record.workflow is not None and "synthetic" in str(record.workflow["name"])
    timeline = env.manager.timeline(record.id)
    summary = timeline.to_summary()
    assert summary["state"] == "completed" and len(summary["ticks"]) == 16
    assert summary["schedule"] == ["propose", "curate", "predict", "assess"]
    graph = env.manager.graph(record.id)
    assert graph is not None and len(graph.edges) > 8


def test_the_same_seed_gives_the_same_run(tmp_path: Path) -> None:
    args = ("--ticks", "3", "--candidates", "4")
    first, again = make(tmp_path / "a", *args), make(tmp_path / "b", *args)
    other = make(tmp_path / "c", *args, "--seed", "2")
    assert trace(first) == trace(again) != trace(other)


def test_it_refuses_a_directory_that_is_not_empty(tmp_path: Path) -> None:
    (tmp_path / "mine.txt").write_text("keep")
    with pytest.raises(subprocess.CalledProcessError):
        make(tmp_path)
    assert [p.name for p in tmp_path.iterdir()] == ["mine.txt"]

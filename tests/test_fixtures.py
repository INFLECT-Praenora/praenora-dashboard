import json
import subprocess
from pathlib import Path

import pytest

from tests.conftest import FIXTURE_NAMES, FIXTURES

FORBIDDEN = ("/Users/", "/home/", "/private/", "/var/folders/")


def test_fixtures_have_no_user_paths() -> None:
    for path in FIXTURES.rglob("*"):
        if path.is_file():
            text = path.read_text(encoding="utf-8")
            for marker in FORBIDDEN:
                assert marker not in text, f"{path} holds {marker}"


def run(binary: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([str(binary), *args], capture_output=True, text=True, check=False)


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_fake_runtime_answers_queries(fake_runtime, fixture_dir, name: str) -> None:
    binary = fake_runtime(name)
    assert (
        run(binary, "version", "--json").stdout == (fixture_dir(name) / "version.json").read_text()
    )
    assert "usage: praenora run" in run(binary, "run", "--help").stdout
    graph = json.loads(run(binary, "graph", "cfg.yaml", "--format", "json", "--json").stdout)
    assert graph["result"]["schedule"] == ["estimate", "predict"]
    entry = json.loads(run(binary, "catalog", "show", "example.predict@0.1.0", "--json").stdout)
    assert entry["result"]["kind"] == "capability-definition"


@pytest.mark.parametrize("name", FIXTURE_NAMES)
def test_fake_runtime_replays_run(fake_runtime, fixture_dir, tmp_path: Path, name: str) -> None:
    src = fixture_dir(name)
    out, log, status = tmp_path / "out", tmp_path / "run.log", tmp_path / "status.json"
    done = run(
        fake_runtime(name), "run", "cfg.yaml", "--output-dir", str(out), "--status-file",
        str(status), "--log-level", "debug", "--log-format", "json", "--log-file", str(log),
        "--trace", "--json",
    )  # fmt: skip
    assert done.returncode == 0
    assert json.loads(done.stdout)["result"]["state"] == "completed"
    assert log.read_text().count("\n") == (src / "run.log").read_text().count("\n")
    trace = (out / "trace" / "messages.jsonl").read_text()
    assert trace == (src / "out" / "trace" / "messages.jsonl").read_text()
    assert json.loads(status.read_text())["workflow"]["state"] == "completed"
    assert (out / "run-record.json").is_file()


def test_fake_runtime_validation_failure(fake_runtime, tmp_path: Path) -> None:
    done = run(
        fake_runtime(exit_code=3), "run", "cfg.yaml", "--output-dir", str(tmp_path), "--json"
    )
    assert done.returncode == 3
    assert json.loads(done.stdout)["ok"] is False


def test_frontend_fixture_is_current() -> None:
    from scripts.export_frontend_fixture import FILES

    for target, render in FILES.items():
        assert target.read_text() == render(), "run python -m scripts.export_frontend_fixture"

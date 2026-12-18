import json
import logging
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from praenora_dashboard.app import create_app
from praenora_dashboard.config import Settings
from praenora_dashboard.preload import PreloadError
from tests.conftest import FIXTURES
from tests.fakes.runtime import make_fake_runtime

WS = Path(__file__).parent / "fixtures" / "workspaces" / "estimate-predict"
FIXTURE = FIXTURES / "develop-estimate-predict"


def q(path: Path) -> str:
    """`path` as a TOML string."""
    return json.dumps(str(path))


def write(path: Path, text: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def start(settings: Settings) -> TestClient:
    return TestClient(create_app(settings), base_url="http://127.0.0.1")


def preload_lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [r.getMessage() for r in caplog.records if "preload" in r.getMessage()]


def test_a_start_registers_the_runtimes_and_workspaces_of_the_preload_file(
    tmp_path: Path, caplog
) -> None:
    root = make_fake_runtime(tmp_path / "stage", FIXTURE).parent.parent
    file = write(
        tmp_path / "preload.toml",
        f'[[runtime]]\npath = {q(root)}\nname = "prototype"\n\n'
        f'[[workspace]]\nname = "examples"\nroot = {q(WS)}\nmodule_paths = ["modules"]\n'
        'run_cwd = "config"\n',
    )
    with caplog.at_level(logging.INFO), start(Settings(data_dir=tmp_path / "d", preload=file)) as c:
        (rt,) = c.get("/api/runtimes").json()
        (ws,) = c.get("/api/workspaces").json()
    assert (rt["kind"], rt["name"], rt["root"], rt["status"]) == (
        "local", "prototype", str(root.resolve()), "ok",
    )  # fmt: skip
    assert ws == {
        "id": ws["id"],
        "name": "examples",
        "root": str(WS.resolve()),
        "module_paths": ["modules"],
        "provider_paths": [],
        "catalog_paths": [],
        "run_cwd": "config",
    }
    lines = preload_lines(caplog)
    assert len(lines) == 2 and all("registered" in line for line in lines), lines


def test_a_second_start_keeps_what_is_present_as_it_is(tmp_path: Path, caplog) -> None:
    root = make_fake_runtime(tmp_path / "stage", FIXTURE).parent.parent
    file = write(
        tmp_path / "preload.toml",
        f'[[runtime]]\npath = {q(root)}\n\n[[workspace]]\nname = "examples"\nroot = {q(WS)}\n',
    )
    settings = Settings(data_dir=tmp_path / "d", preload=file)
    with start(settings) as c:
        runtimes = c.get("/api/runtimes").json()
        (ws,) = c.get("/api/workspaces").json()
        changed = {**ws, "name": "renamed", "module_paths": ["mods"], "run_cwd": "config"}
        assert c.put(f"/api/workspaces/{ws['id']}", json=changed).status_code == 200
    caplog.clear()
    with caplog.at_level(logging.INFO), start(settings) as c:
        assert c.get("/api/runtimes").json() == runtimes  # not probed again either
        assert c.get("/api/workspaces").json() == [changed]
    lines = preload_lines(caplog)
    assert len(lines) == 2 and all("already present" in line for line in lines), lines


def test_relative_paths_resolve_against_the_preload_files_directory(
    tmp_path: Path, monkeypatch
) -> None:
    image = tmp_path / "image"
    make_fake_runtime(image / "stage", FIXTURE)
    (image / "workflow").mkdir()
    write(
        image / "preload.toml",
        '[[runtime]]\npath = "stage"\n\n'
        '[[workspace]]\nname = "w"\nroot = "workflow"\nmodule_paths = ["../stage/lib"]\n',
    )
    monkeypatch.chdir(tmp_path)  # not the file's directory
    settings = Settings(data_dir=tmp_path / "d", preload=Path("image/preload.toml"))
    with start(settings) as c:
        (rt,) = c.get("/api/runtimes").json()
        (ws,) = c.get("/api/workspaces").json()
    assert (rt["name"], rt["root"]) == ("stage", str((image / "stage").resolve()))
    assert ws["root"] == str((image / "workflow").resolve())
    assert ws["module_paths"] == ["../stage/lib"]  # still relative to the root


@pytest.mark.parametrize(
    "entry, reason",
    [
        ('[[workspace]]\nname = "x"\nroot = {ws}\n', "outside the allowed directories"),
        (
            '[[workspace]]\nname = "x"\nroot = {allowed}\ncatalog_paths = [".."]\n',
            "outside the allowed directories",
        ),
        ("[[runtime]]\npath = {outside}\n", "outside the allowed directories"),
        ("[[runtime]]\npath = {empty}\n", "no bin/praenora"),
        ('[[workspace]]\nname = "x"\nroot = {file}\n', "is not a directory"),
    ],
)
def test_an_entry_that_cannot_be_registered_stops_the_start(
    tmp_path: Path, entry: str, reason: str
) -> None:
    allowed = tmp_path / "allowed"
    inside = make_fake_runtime(allowed / "stage", FIXTURE).parent.parent
    outside = make_fake_runtime(tmp_path / "outside", FIXTURE).parent.parent
    (allowed / "empty").mkdir()
    write(allowed / "file", "")
    paths = {"ws": WS, "allowed": allowed, "outside": outside}
    paths |= {"empty": allowed / "empty", "file": allowed / "file"}
    file = write(
        tmp_path / "preload.toml",
        f"[[runtime]]\npath = {q(inside)}\n\n"
        + entry.format(**{k: q(v) for k, v in paths.items()}),
    )
    settings = Settings(data_dir=tmp_path / "d", allowed_roots=[allowed], preload=file)
    with pytest.raises(PreloadError) as caught, start(settings):
        pass
    message = str(caught.value)
    kind = "workspace" if "workspace" in entry else "runtime"
    number = 1 if kind == "workspace" else 2
    assert str(file) in message and f"[[{kind}]] {number}" in message, message
    assert reason in message, message
    with start(Settings(data_dir=tmp_path / "d")) as c:  # checked before any was registered
        assert c.get("/api/runtimes").json() == []


@pytest.mark.parametrize(
    "text, reason",
    [
        (None, "No such file or directory"),
        ("[[runtime]\n", "not valid TOML"),
        ('[[runtime]]\nname = "x"\n', "[[runtime]] 1: path: Field required"),
        (
            '[[workspace]]\nname = "x"\nroot = "."\nmodule_path = ["m"]\n',
            "[[workspace]] 1: module_path: Extra inputs are not permitted",
        ),
        ('[[workspace]]\nname = "x"\nroot = "."\nrun_cwd = "home"\n', "[[workspace]] 1: run_cwd"),
        ('[[runtimes]]\npath = "x"\n', "runtimes: Extra inputs are not permitted"),
    ],
)  # fmt: skip
def test_serve_refuses_an_invalid_preload_file(
    tmp_path: Path, monkeypatch, capsys, text: str | None, reason: str
) -> None:
    import uvicorn

    from praenora_dashboard.cli import main

    started: list[object] = []
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: started.append(a))
    file = tmp_path / "preload.toml"
    if text is not None:
        file.write_text(text)
    assert main(["serve", "--data-dir", str(tmp_path / "d"), "--preload", str(file)]) == 2
    assert started == []
    err = capsys.readouterr().err
    assert str(file) in err and reason in err, err


def test_serve_exits_when_an_entry_cannot_be_registered(tmp_path: Path) -> None:
    file = write(tmp_path / "preload.toml", '[[runtime]]\npath = "stage"\n')  # no bin/praenora
    argv = ["serve", "--data-dir", str(tmp_path / "d"), "--port", "0", "--preload", str(file)]
    done = subprocess.run(
        [sys.executable, "-m", "praenora_dashboard", *argv],
        capture_output=True,
        text=True,
        timeout=60,  # a server that started would serve until then
        check=False,
    )
    assert done.returncode != 0
    assert str(file) in done.stderr and "[[runtime]] 1" in done.stderr, done.stderr


def test_settings_take_the_preload_file_of_the_environment(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("PRAENORA_DASHBOARD_PRELOAD", str(tmp_path / "a.toml"))
    assert Settings.from_env().preload == tmp_path / "a.toml"
    assert Settings.from_env(preload=tmp_path / "b.toml").preload == tmp_path / "b.toml"
    monkeypatch.setenv("PRAENORA_DASHBOARD_PRELOAD", "")
    assert Settings.from_env().preload is None

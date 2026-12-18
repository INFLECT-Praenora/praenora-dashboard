import asyncio
import json
import shutil
from pathlib import Path
from typing import Literal

import pytest

from praenora_dashboard.db import Database
from praenora_dashboard.paths import PathNotAllowed
from praenora_dashboard.runs.hub import EventHub
from praenora_dashboard.runs.manager import RunError, RunManager, RunRequest
from praenora_dashboard.runs.models import RunOverrides, RunRecord
from praenora_dashboard.runs.store import RunStore
from praenora_dashboard.runtimes.compat import Compat
from praenora_dashboard.runtimes.registry import RuntimeRegistry
from praenora_dashboard.workspaces.models import Workspace
from praenora_dashboard.workspaces.registry import WorkspaceRegistry
from tests.conftest import FIXTURES

WS = Path(__file__).parents[1] / "fixtures" / "workspaces" / "estimate-predict"


class Env:
    def __init__(self, tmp_path: Path, runs: Path | None = None) -> None:
        self.db = Database(tmp_path / "db.sqlite")
        self.db.migrate()
        self.runtimes = RuntimeRegistry(self.db, Compat.load())
        self.workspaces = WorkspaceRegistry(self.db)
        self.store = RunStore(self.db, runs or tmp_path / "runs")
        self.hub = EventHub()
        self.manager = RunManager(self.store, self.runtimes, self.workspaces, self.hub)
        self.ws = self.workspaces.create(Workspace(id="", name="ep", root=str(WS)))

    async def request(
        self,
        binary: Path,
        workspace: Workspace | None = None,
        config: str = "workflow.yaml",
        **overrides,
    ) -> RunRequest:
        runtime = await self.runtimes.add_local(binary)
        return RunRequest(
            runtime_id=runtime.id,
            workspace_id=(workspace or self.ws).id,
            config=config,
            overrides=RunOverrides(**overrides),
        )

    def workspace(
        self, root: Path, config: str, run_cwd: Literal["run", "config"], **paths: list[str]
    ) -> Workspace:
        """A workspace at `root` holding the fixture's configuration as `config`."""
        (root / config).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(WS / "workflow.yaml", root / config)
        ws = Workspace(id="", name="w", root=str(root), run_cwd=run_cwd, **paths)
        return self.workspaces.create(ws)


async def finish(env: Env, run_id: str) -> RunRecord:
    """Wait for a run to end and for the manager to stop following it."""
    record = await asyncio.wait_for(env.manager.wait(run_id), 20)
    async with asyncio.timeout(5):
        while run_id in env.manager.live:
            await asyncio.sleep(0.01)
    return record


async def test_run_completes(fake_runtime, tmp_path: Path) -> None:
    env = Env(tmp_path)
    record = await env.manager.start(await env.request(fake_runtime("v0.2.0-estimate-predict")))
    final = await asyncio.wait_for(env.manager.wait(record.id), 20)
    assert final.state == "completed" and final.exit_code == 0
    assert final.fingerprint and final.fingerprint.startswith("dfaf237c")
    summary = env.manager.timeline(record.id).to_summary()
    assert len(summary["ticks"]) == 12 and summary["state"] == "completed"
    paths = final.paths()
    assert paths.status_history.read_text().count("\n") >= 1
    assert json.loads(paths.graph.read_text())["schedule"] == ["estimate", "predict"]
    argv = json.loads((paths.root / "argv.json").read_text())
    assert "--trace" in argv and "--trace-timings" not in argv
    assert argv[argv.index("--log-level") + 1] == "debug"


async def test_subscriber_sees_every_tick(fake_runtime, tmp_path: Path) -> None:
    env = Env(tmp_path)
    record = await env.manager.start(
        await env.request(fake_runtime("develop-estimate-predict", delay=0.05))
    )
    subscription, summary = env.manager.subscribe(record.id)
    ticks = {t["tick"] for t in summary["ticks"] if t["duration_ns"] is not None}
    states: list[str] = []
    async with asyncio.timeout(20):
        async for batch in subscription:
            for event in batch:
                if event["kind"] == "tick":
                    ticks.add(event["tick"])
                if event["kind"] == "run.state":
                    states.append(event["state"])
            if "completed" in states:
                break
    assert ticks == set(range(12))
    final = await env.manager.wait(record.id)
    assert env.manager.timeline(final.id).to_summary()["has_timings"] is True


async def test_stop_mid_run(fake_runtime, tmp_path: Path) -> None:
    env = Env(tmp_path)
    record = await env.manager.start(
        await env.request(fake_runtime("v0.2.0-estimate-predict", delay=0.3))
    )
    async with asyncio.timeout(10):
        while not env.manager.timeline(record.id).ticks:
            await asyncio.sleep(0.05)
    await env.manager.stop(record.id)
    final = await asyncio.wait_for(env.manager.wait(record.id), 20)
    assert final.state == "stopped" and final.exit_code == 130
    assert env.manager.timeline(record.id).state == "stopped"


async def test_validation_failure(fake_runtime, tmp_path: Path) -> None:
    env = Env(tmp_path)
    record = await env.manager.start(await env.request(fake_runtime(exit_code=3)))
    final = await asyncio.wait_for(env.manager.wait(record.id), 20)
    assert final.state == "failed" and final.exit_code == 3
    assert final.error is not None and final.error["name"] == "CONFIG_INVALID"
    summary = env.manager.timeline(record.id).to_summary()
    assert summary["ticks"] == [] and summary["state"] == "failed"


async def test_missing_runtime_refused(fake_runtime, tmp_path: Path) -> None:
    env = Env(tmp_path)
    binary = fake_runtime()
    request = await env.request(binary)
    binary.unlink()
    with pytest.raises(RunError, match="missing"):
        await env.manager.start(request)


async def test_config_outside_workspace_refused(fake_runtime, tmp_path: Path) -> None:
    env = Env(tmp_path)
    request = await env.request(fake_runtime())
    with pytest.raises(PathNotAllowed, match="outside"):  # 403, as for graph and validate
        await env.manager.start(request.model_copy(update={"config": "../../conftest.py"}))


async def test_launches_made_at_once_respect_the_limit(fake_runtime, tmp_path: Path) -> None:
    env = Env(tmp_path)
    env.manager.max_live = 1
    request = await env.request(fake_runtime(delay=0.3))
    results = await asyncio.gather(
        env.manager.start(request), env.manager.start(request), return_exceptions=True
    )
    started = [r for r in results if isinstance(r, RunRecord)]
    for record in started:
        await env.manager.stop(record.id)
        await finish(env, record.id)
    assert len(started) == 1
    assert [str(r) for r in results if isinstance(r, RunError)] == ["1 runs are already running"]


async def test_failed_launches_and_ended_runs_free_their_slot(fake_runtime, tmp_path: Path) -> None:
    env = Env(tmp_path)
    env.manager.max_live = 1
    request = await env.request(fake_runtime())
    with pytest.raises(RunError, match="does not exist"):
        await env.manager.start(request.model_copy(update={"config": "missing.yaml"}))
    first = await env.manager.start(request)
    assert (await finish(env, first.id)).state == "completed"
    second = await env.manager.start(request)
    assert (await finish(env, second.id)).state == "completed"


def started_in(record: RunRecord) -> Path:
    """The working directory the fake runtime reported."""
    return Path((record.paths().out / "cwd.txt").read_text())


async def test_runs_start_in_their_run_directory_by_default(fake_runtime, tmp_path: Path) -> None:
    env = Env(tmp_path)
    assert env.ws.run_cwd == "run"
    record = await env.manager.start(await env.request(fake_runtime()))
    final = await finish(env, record.id)
    assert final.state == "completed"
    root = final.paths().root
    assert started_in(final) == root.resolve()
    assert final.cwd == str(root) and env.store.require(record.id).cwd == str(root)


async def test_config_mode_starts_in_the_configuration_directory(
    fake_runtime, tmp_path: Path
) -> None:
    env = Env(tmp_path)
    root = tmp_path / "ws"
    ws = env.workspace(root, "nested/workflow.yaml", "config")
    record = await env.manager.start(await env.request(fake_runtime(), ws, "nested/workflow.yaml"))
    final = await finish(env, record.id)
    assert final.state == "completed"
    assert started_in(final) == (root / "nested").resolve()
    assert env.store.require(record.id).cwd == str((root / "nested").resolve())
    paths = final.paths()  # the run's own files still land in its directory
    assert paths.root == tmp_path / "runs" / record.id
    for path in (paths.log, paths.status, paths.record, paths.stdout, paths.root / "argv.json"):
        assert path.is_file(), path
    assert len(env.manager.timeline(record.id).to_summary()["ticks"]) == 12
    assert sorted(p.relative_to(root).as_posix() for p in root.rglob("*")) == [
        "nested",
        "nested/workflow.yaml",
    ]


async def test_a_module_reading_from_the_current_directory_needs_config_mode(
    fake_runtime, tmp_path: Path
) -> None:
    env = Env(tmp_path)
    root = tmp_path / "ws"
    (root / "models").mkdir(parents=True)
    (root / "models" / "toy.json").write_text("{}")
    binary = fake_runtime(reads="models/toy.json")
    states: dict[str, str] = {}
    for mode in ("run", "config"):
        ws = env.workspace(root, "workflow.yaml", mode)
        record = await env.manager.start(await env.request(binary, ws))
        states[mode] = (await finish(env, record.id)).state
    assert states == {"run": "failed", "config": "completed"}


@pytest.mark.parametrize("run_cwd", ["run", "config"])
async def test_a_relative_data_directory_puts_absolute_paths_on_the_command_line(
    fake_runtime, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, run_cwd: Literal["run", "config"]
) -> None:
    monkeypatch.chdir(tmp_path)
    env = Env(tmp_path, runs=Path("data") / "runs")
    ws = env.workspace(tmp_path / "ws", "workflow.yaml", run_cwd, module_paths=["modules"])
    record = await env.manager.start(await env.request(fake_runtime(), ws))
    final = await finish(env, record.id)
    assert final.state == "completed"
    argv = json.loads((final.paths().root / "argv.json").read_text())
    assert Path(argv[2]).is_absolute()
    for flag in ("--module-path", "--output-dir", "--status-file", "--log-file"):
        assert Path(argv[argv.index(flag) + 1]).is_absolute(), flag
    assert final.cwd is not None and Path(final.cwd).is_absolute()
    assert (tmp_path / "data" / "runs" / record.id / "out" / "run-record.json").is_file()
    assert len(env.manager.timeline(record.id).to_summary()["ticks"]) == 12


def test_import_fixture_dir(tmp_path: Path) -> None:
    env = Env(tmp_path)
    record = env.store.import_dir(FIXTURES / "v0.2.0-estimate-predict")
    assert (record.source, record.state) == ("imported", "completed")
    assert record.fingerprint and record.workflow == {
        "name": "example.estimate-predict",
        "version": "0.1.0",
    }
    assert len(env.manager.timeline(record.id).to_summary()["ticks"]) == 12
    graph = env.manager.graph(record.id)
    assert graph is not None and len(graph.nodes) == 5
    assert [r.id for r in env.store.list()] == [record.id]

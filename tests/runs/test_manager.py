import asyncio
import json
from pathlib import Path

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
    def __init__(self, tmp_path: Path) -> None:
        self.db = Database(tmp_path / "db.sqlite")
        self.db.migrate()
        self.runtimes = RuntimeRegistry(self.db, Compat.load())
        self.workspaces = WorkspaceRegistry(self.db)
        self.store = RunStore(self.db, tmp_path / "runs")
        self.hub = EventHub()
        self.manager = RunManager(self.store, self.runtimes, self.workspaces, self.hub)
        self.ws = self.workspaces.create(Workspace(id="", name="ep", root=str(WS)))

    async def request(self, binary: Path, **overrides) -> RunRequest:
        runtime = await self.runtimes.add_local(binary)
        return RunRequest(
            runtime_id=runtime.id,
            workspace_id=self.ws.id,
            config="workflow.yaml",
            overrides=RunOverrides(**overrides),
        )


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

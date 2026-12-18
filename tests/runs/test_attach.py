import asyncio

import httpx

from praenora_dashboard.db import Database
from praenora_dashboard.runs.driver_attach import AttachmentRegistry
from praenora_dashboard.runs.hub import EventHub
from praenora_dashboard.runs.manager import RunManager
from praenora_dashboard.runs.store import RunStore
from praenora_dashboard.runs.timeline import RunTimeline
from praenora_dashboard.runtimes.compat import Compat
from praenora_dashboard.runtimes.registry import RuntimeRegistry
from praenora_dashboard.workspaces.registry import WorkspaceRegistry

TOKEN = "t" * 32


class FakeControlServer:
    """One run that completes two ticks per status poll, finishing at six."""

    def __init__(self) -> None:
        self.polls = 0
        self.auth: list[str | None] = []
        self.stopped = False
        self.created_at = "2026-12-01T10:00:00.000000001Z"

    def restart(self) -> None:
        """The server restarted (`praenora serve`, a new `run --listen`): ids start again at 1."""
        self.polls, self.stopped = 0, False
        self.created_at = "2026-12-01T11:00:00.000000002Z"

    def ticks(self) -> int:
        return min(self.polls * 2, 6)

    def state(self) -> str:
        return "stopped" if self.stopped else "completed" if self.ticks() >= 6 else "running"

    def entry(self) -> dict:
        return {
            "id": "1",
            "workflow": {"name": "wf", "version": "0.1.0"},
            "state": self.state(),
            "ticks_completed": self.ticks(),
            "configuration": "workflow.yaml",
            "created_at": self.created_at,
        }

    def status(self) -> dict:
        n = self.ticks()

        def step(name: str, module: str) -> dict:
            return {
                "step": name,
                "module_name": module,
                "module_version": "0.1.0",
                "invocations": n,
                "last_duration_ns": 1000,
                "state": "ready",
            }

        return {
            "kind": "status-snapshot",
            "format_version": "0.1.0",
            "workflow": {
                "name": "wf",
                "version": "0.1.0",
                "state": self.state(),
                "ticks_completed": n,
                "logical_time": float(n),
                "last_tick_duration_ns": 5000,
                "health": "healthy",
            },
            "steps": [step("estimate", "est"), step("predict", "pred")],
        }

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.auth.append(request.headers.get("authorization"))
        path = request.url.path
        if path == "/v0/runs":
            return httpx.Response(200, json={"runs": [self.entry()]})
        if path == "/v0/runs/1":
            self.polls += 1
            return httpx.Response(200, json=self.status())
        if path == "/v0/runs/1/stop" and request.method == "POST":
            self.stopped = True
            return httpx.Response(202, json=self.entry())
        return httpx.Response(404, json={"error": {"code": "NOT_FOUND"}})


def setup(tmp_path, handler):
    db = Database(tmp_path / "db.sqlite")
    db.migrate()
    store = RunStore(db, tmp_path / "runs")
    manager = RunManager(
        store, RuntimeRegistry(db, Compat.load()), WorkspaceRegistry(db), EventHub()
    )
    registry = AttachmentRegistry(store, manager, transport=httpx.MockTransport(handler))
    return store, manager, registry


async def test_attached_run_timeline_grows_from_status_polls(tmp_path):
    server = FakeControlServer()
    store, manager, registry = setup(tmp_path, server.handler)
    attachment = await registry.attach("http://127.0.0.1:7000", TOKEN, follow=False)
    (run_id,) = attachment.run_ids()
    record = store.require(run_id)
    assert record.source == "attached" and record.workflow == {"name": "wf", "version": "0.1.0"}
    subscription, summary = manager.subscribe(run_id)
    assert [t["tick"] for t in summary["ticks"]] == [1]
    assert summary["schedule"] == ["estimate", "predict"]

    await attachment.poll_once()
    await attachment.poll_once()
    await asyncio.sleep(0)
    timeline = manager.timeline(run_id)
    assert sorted(timeline.ticks) == [1, 3, 5]
    assert [i.step for i in timeline.ticks[5].invocations] == ["estimate", "predict"]
    assert timeline.state == "completed"
    assert store.require(run_id).state == "completed"
    assert run_id not in manager.live
    kinds: set[str] = set()
    async for batch in subscription:
        kinds |= {e["kind"] for e in batch}
    assert {"tick", "invocation", "status", "run.state"} <= kinds
    assert set(server.auth) == {f"Bearer {TOKEN}"}


async def test_stop_is_forwarded_to_the_server(tmp_path):
    server = FakeControlServer()
    _, manager, registry = setup(tmp_path, server.handler)
    attachment = await registry.attach("http://127.0.0.1:7000", TOKEN, follow=False)
    (run_id,) = attachment.run_ids()
    await manager.stop(run_id)
    assert server.stopped
    await attachment.poll_once()
    await asyncio.sleep(0)
    assert manager.timeline(run_id).state == "stopped"


async def test_unreachable_server_is_reported_not_raised(tmp_path):
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    _, _, registry = setup(tmp_path, refuse)
    attachment = await registry.attach("http://127.0.0.1:7001", None, follow=False)
    assert attachment.run_ids() == []
    assert "connection refused" in (attachment.error or "")
    assert [a.id for a in registry.list()] == [attachment.id]
    assert await registry.detach(attachment.id)
    assert registry.list() == []


async def test_a_run_whose_server_goes_away_is_closed_as_disconnected(tmp_path):
    # `praenora run --listen` stops serving when its run ends, often before the final poll.
    server = FakeControlServer()
    gone = {"yes": False}

    def handler(request: httpx.Request) -> httpx.Response:
        if gone["yes"]:
            raise httpx.ConnectError("connection refused", request=request)
        return server.handler(request)

    _, manager, registry = setup(tmp_path, handler)
    registry.lost_after = 2
    attachment = await registry.attach("http://127.0.0.1:7000", None, follow=False)
    (run_id,) = attachment.run_ids()
    gone["yes"] = True
    assert not await attachment.poll_once()
    assert manager.timeline(run_id).state == "running"  # one failure may be a hiccup
    assert not await attachment.poll_once()
    await asyncio.sleep(0)
    timeline = manager.timeline(run_id)
    assert timeline.state == "stopped"
    assert timeline.error is not None and timeline.error["name"] == "DISCONNECTED"
    assert run_id not in manager.live


class OwnedRun:
    """A run the dashboard launched, as the manager sees it."""

    def __init__(self, record, fail: bool = False) -> None:
        self.record, self.fail, self.stopped = record, fail, False
        self.timeline = RunTimeline([])
        self.done = asyncio.Event()
        self.owned = True

    async def stop(self) -> None:
        self.stopped = True
        self.done.set()
        if self.fail:
            raise RuntimeError("boom")


async def test_shutdown_stops_launched_runs_but_never_attached_ones(tmp_path):
    server = FakeControlServer()
    store, manager, registry = setup(tmp_path, server.handler)
    await registry.attach("http://127.0.0.1:7000", None, follow=False)
    failing = OwnedRun(store.create(name="a", config="c"), fail=True)
    healthy = OwnedRun(store.create(name="b", config="c"))
    manager.live[failing.record.id] = failing
    manager.live[healthy.record.id] = healthy
    await manager.shutdown()
    assert failing.stopped and healthy.stopped
    assert not server.stopped


async def test_a_run_that_vanishes_from_the_server_closes_alone(tmp_path):
    server = FakeControlServer()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v0/runs":
            vanished = {"id": "0", "workflow": {"name": "old", "version": "1"}, "state": "running"}
            return httpx.Response(200, json={"runs": [vanished, server.entry()]})
        if request.url.path == "/v0/runs/0":
            return httpx.Response(404, json={"error": {"code": "NOT_FOUND"}})
        return server.handler(request)

    _, manager, registry = setup(tmp_path, handler)
    registry.lost_after = 1
    attachment = await registry.attach("http://127.0.0.1:7000", None, follow=False)
    vanished_id, live_id = attachment.run_ids()
    await asyncio.sleep(0)
    gone = manager.timeline(vanished_id)
    assert gone.state == "stopped" and gone.error is not None and gone.error["name"] == "GONE"
    assert manager.timeline(live_id).state == "running" and live_id in manager.live
    assert attachment.error is None


async def test_a_run_id_reused_after_the_server_restarts_is_followed(tmp_path):
    server = FakeControlServer()
    store, manager, registry = setup(tmp_path, server.handler)
    attachment = await registry.attach("http://127.0.0.1:7000", None, follow=False)
    await attachment.poll_once()
    await attachment.poll_once()
    (first,) = attachment.run_ids()
    assert store.require(first).state == "completed"
    server.restart()
    await attachment.poll_once()
    assert attachment.run_ids()[0] == first
    (second,) = attachment.run_ids()[1:]
    assert store.require(second).started_at == "2026-12-01T11:00:00.000000002Z"
    assert manager.timeline(second).state == "running" and second in manager.live
    assert sorted(manager.timeline(first).ticks) == [1, 3, 5]


async def test_a_run_finished_before_attaching_does_not_hide_its_id_after_a_restart(tmp_path):
    server = FakeControlServer()
    server.polls = 3  # its one run has completed
    _, manager, registry = setup(tmp_path, server.handler)
    attachment = await registry.attach("http://127.0.0.1:7000", None, follow=False)
    assert attachment.run_ids() == []
    server.restart()
    await attachment.poll_once()
    (run_id,) = attachment.run_ids()
    assert manager.timeline(run_id).state == "running"


async def test_a_run_followed_when_its_server_restarts_closes_as_gone(tmp_path):
    server = FakeControlServer()
    _, manager, registry = setup(tmp_path, server.handler)
    attachment = await registry.attach("http://127.0.0.1:7000", None, follow=False)
    await attachment.poll_once()
    (old,) = attachment.run_ids()
    server.restart()
    await attachment.poll_once()
    await asyncio.sleep(0)
    timeline = manager.timeline(old)
    assert timeline.state == "stopped"
    assert timeline.error is not None and timeline.error["name"] == "GONE"
    assert sorted(timeline.ticks) == [1, 3]
    (new,) = attachment.run_ids()[1:]
    assert sorted(manager.timeline(new).ticks) == [1]

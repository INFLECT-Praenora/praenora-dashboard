"""Start, stop and look into runs."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path
from typing import Any, Protocol

from pydantic import BaseModel, Field

from praenora_dashboard.paths import confine
from praenora_dashboard.runs.driver_cli import LiveRun, build_run_argv
from praenora_dashboard.runs.hub import EventHub, Subscription
from praenora_dashboard.runs.models import RunOverrides, RunRecord
from praenora_dashboard.runs.store import RunStore
from praenora_dashboard.runs.timeline import FINISHED, RunTimeline, load_run_timeline
from praenora_dashboard.runtimes.cli import CliError, RuntimeCli
from praenora_dashboard.runtimes.registry import RuntimeRegistry
from praenora_dashboard.workspaces.graph import assemble_graph, build_graph, workspace_search_args
from praenora_dashboard.workspaces.models import WorkflowGraph
from praenora_dashboard.workspaces.registry import WorkspaceRegistry

TIMELINE_CACHE = 8


class RunError(RuntimeError):
    pass


class RunRequest(BaseModel):
    runtime_id: str
    workspace_id: str
    config: str
    name: str | None = None
    overrides: RunOverrides = Field(default_factory=RunOverrides)


log = logging.getLogger(__name__)


class Followed(Protocol):
    """A run being followed: one the manager launched, or one on a control-API server."""

    record: RunRecord
    timeline: RunTimeline
    done: asyncio.Event
    owned: bool  # launched by this server (an attached run belongs to its own server)

    async def stop(self) -> None: ...


class RunManager:
    def __init__(
        self,
        store: RunStore,
        runtimes: RuntimeRegistry,
        workspaces: WorkspaceRegistry,
        hub: EventHub,
        max_live: int = 4,
    ) -> None:
        self.store, self.runtimes, self.workspaces, self.hub = store, runtimes, workspaces, hub
        self.max_live = max_live
        self.live: dict[str, Followed] = {}
        self._cache: OrderedDict[str, RunTimeline] = OrderedDict()
        self._slots = 0  # launches in progress, and launched runs not yet reaped

    async def start(self, req: RunRequest) -> RunRecord:
        if self._slots >= self.max_live:
            raise RunError(f"{self.max_live} runs are already running")
        self._slots += 1  # before the first await, so that launches made at once see it
        try:
            live = await self._launch(req)
        except BaseException:
            self._slots -= 1
            raise
        asyncio.get_running_loop().create_task(self._reap(live, slot=True))
        return live.record

    async def _launch(self, req: RunRequest) -> LiveRun:
        runtime = await self.runtimes.ensure_fresh(req.runtime_id)
        if runtime.status != "ok":
            raise RunError(f"runtime {runtime.name} is {runtime.status}: {runtime.error}")
        ws = self.workspaces.require(req.workspace_id)
        config = confine(Path(ws.root) / req.config, [Path(ws.root)])
        if not config.is_file():
            raise RunError(f"configuration {req.config} does not exist")
        cli = RuntimeCli(Path(runtime.binary))
        graph: WorkflowGraph | None
        try:
            graph = await build_graph(cli, ws, req.config)
        except CliError:
            graph = None  # the run reports the problem itself
        record = self.store.create(
            name=req.name or (graph.workflow.get("name") if graph else None) or req.config,
            runtime_id=runtime.id,
            workspace_id=ws.id,
            config=req.config,
            overrides=req.overrides,
            workflow=graph.workflow if graph else None,
        )
        paths = record.paths()
        # The configuration's directory lies under the workspace root, as `config` does.
        cwd = config.parent if ws.run_cwd == "config" else paths.root.absolute()
        record.cwd = str(cwd)
        if graph is not None:
            paths.graph.write_text(graph.model_dump_json(indent=1))
        argv = build_run_argv(runtime, config, workspace_search_args(ws), paths, req.overrides)
        timeline = RunTimeline(graph.schedule if graph else [])
        live = LiveRun(record, argv, timeline, self.hub, self._on_update)
        self.live[record.id] = live
        try:
            await live.start()
        except OSError as exc:
            self.live.pop(record.id, None)
            record.state, record.error = "failed", {"name": "SPAWN_FAILED", "message": str(exc)}
            self.store.save(record)
            raise RunError(f"could not start {runtime.binary}: {exc}") from exc
        return live

    def adopt(self, run: Followed) -> None:
        """Follow a run this manager did not start (an attached one) until it is done."""
        self.live[run.record.id] = run
        asyncio.get_running_loop().create_task(self._reap(run))

    def _on_update(self, record: RunRecord) -> None:
        self.store.save(record)

    async def _reap(self, live: Followed, slot: bool = False) -> None:
        await live.done.wait()
        self.live.pop(live.record.id, None)
        if slot:
            self._slots -= 1
        self._remember(live.record.id, live.timeline)

    def _remember(self, run_id: str, timeline: RunTimeline) -> None:
        self._cache[run_id] = timeline
        self._cache.move_to_end(run_id)
        while len(self._cache) > TIMELINE_CACHE:
            self._cache.popitem(last=False)

    async def stop(self, run_id: str) -> RunRecord:
        live = self.live.get(run_id)
        if live is None:
            raise RunError(f"run {run_id} is not running")
        await live.stop()
        return live.record

    async def wait(self, run_id: str) -> RunRecord:
        live = self.live.get(run_id)
        if live is not None:
            await live.done.wait()
        return self.store.require(run_id)

    def timeline(self, run_id: str) -> RunTimeline:
        """The run's timeline. A followed run's changes on the event loop: read it there."""
        live = self.live.get(run_id)
        if live is not None:
            return live.timeline
        timeline = self._cached(run_id)
        if timeline is None:
            timeline = self._replay(run_id)
            self._remember(run_id, timeline)
        return timeline

    async def read_timeline[T](self, run_id: str, read: Callable[[RunTimeline], T]) -> T:
        """`read` the run's timeline: on the event loop while the run is followed, as the loop
        is changing it; in a thread once it is over, as nothing changes it then."""
        live = self.live.get(run_id)
        if live is not None:
            return read(live.timeline)
        timeline = self._cached(run_id)
        if timeline is None:
            timeline = await asyncio.to_thread(self._replay, run_id)
            self._remember(run_id, timeline)
        return await asyncio.to_thread(read, timeline)

    def _cached(self, run_id: str) -> RunTimeline | None:
        timeline = self._cache.get(run_id)
        if timeline is not None:
            self._cache.move_to_end(run_id)
        return timeline

    def _replay(self, run_id: str) -> RunTimeline:
        """Load a run's timeline from its files."""
        record = self.store.require(run_id)
        timeline = load_run_timeline(record.paths())
        if record.state in ("failed", "stopped") and timeline.state not in (
            "failed",
            "stopped",
            "completed",
        ):
            timeline.state, timeline.error = record.state, record.error
        elif timeline.state == "created" and record.state in FINISHED:  # a run without a log
            timeline.state = record.state
            timeline.started_at, timeline.finished_at = record.started_at, record.finished_at
        return timeline

    def subscribe(self, run_id: str) -> tuple[Subscription, dict[str, Any]]:
        """A subscription and the summary it continues from (taken without yielding)."""
        subscription = self.hub.subscribe(run_id)
        summary = self.timeline(run_id).to_summary()
        if run_id not in self.live:
            subscription.close()
        return subscription, summary

    def graph(self, run_id: str) -> WorkflowGraph | None:
        path = self.store.require(run_id).paths().graph
        try:
            doc = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            return None
        if "nodes" in doc:
            return WorkflowGraph.model_validate(doc)
        return assemble_graph(doc, None, {}, None)

    def delete(self, run_id: str) -> bool:
        if run_id in self.live:
            raise RunError(f"run {run_id} is still running")
        self._cache.pop(run_id, None)
        return self.store.delete(run_id)

    async def shutdown(self) -> None:
        """Stop the runs this server launched. Attached runs keep running on their servers."""
        stopping: list[Followed] = []
        for run in list(self.live.values()):
            if not run.owned:
                continue
            try:
                await run.stop()
                stopping.append(run)
            except Exception:
                log.exception("could not stop run %s", run.record.id)
        for run in stopping:
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(run.done.wait(), 20)

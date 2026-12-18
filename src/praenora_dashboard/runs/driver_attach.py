"""Follow runs on a runtime's control-API server (`praenora serve`, `praenora run --listen`).

The server is polled: `GET /v0/runs` for its runs, then each unfinished run's status snapshot.
Ticks come from status deltas, so a tick completed between two polls has no timing of its own;
the latest tick's durations are recorded. Tokens are held in memory only, never stored.
Remote runs are known by their id and `created_at`, since a restarted server numbers its runs
from 1 again.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import secrets
import time
from datetime import UTC, datetime
from typing import Any, cast, get_args
from urllib.parse import urlsplit

import httpx

from praenora_dashboard.runs.events import (
    InvocationEvent,
    RunState,
    RunStateEvent,
    StatusEvent,
    StepReadyEvent,
    TickEvent,
)
from praenora_dashboard.runs.manager import RunManager
from praenora_dashboard.runs.models import RunRecord
from praenora_dashboard.runs.store import RunStore
from praenora_dashboard.runs.timeline import FINISHED, RunTimeline

POLL_S = 0.5
LOST_AFTER = 6  # failed polls (3 s) before unfinished runs are closed as disconnected
RUN_STATES = set(get_args(RunState))

type RemoteKey = tuple[str, str]  # (id, created_at) of a run entry


def _remote_key(entry: dict[str, Any]) -> RemoteKey:
    return str(entry.get("id")), str(entry.get("created_at") or "")


class AttachError(Exception):
    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


def _now() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


class AttachedRun:
    """One run on a control-API server; quacks like a LiveRun for the manager."""

    owned = False  # its server's run: shutting the dashboard down must not stop it

    def __init__(self, attachment: Attachment, remote_id: str, record: RunRecord) -> None:
        self.attachment, self.remote_id, self.record = attachment, remote_id, record
        self.timeline = RunTimeline([])
        self.done = asyncio.Event()
        self._ticks = 0
        self._calls: dict[str, int] = {}
        self._steps_seen = False

    def apply_status(self, snapshot: dict[str, Any]) -> list[Any]:
        events: list[Any] = []
        apply = self.timeline.apply
        wf = snapshot.get("workflow") or {}
        steps = [s for s in snapshot.get("steps") or [] if isinstance(s, dict) and s.get("step")]
        module = lambda s: f"{s.get('module_name')}@{s.get('module_version')}"  # noqa: E731
        if not self._steps_seen and steps:
            self._steps_seen = True
            for s in steps:
                events += apply(StepReadyEvent(step=s["step"], module=module(s), at=_now()))
        ticks = int(wf.get("ticks_completed") or 0)
        if ticks > self._ticks:
            tick, end_ns = ticks - 1, time.time_ns()
            for s in steps:
                calls = int(s.get("invocations") or 0)
                if calls > self._calls.get(s["step"], 0) and s.get("last_duration_ns") is not None:
                    events += apply(
                        InvocationEvent(
                            tick=tick,
                            step=s["step"],
                            module=module(s),
                            duration_ns=int(s["last_duration_ns"]),
                            end_ns=end_ns,
                        )
                    )
                self._calls[s["step"]] = calls
            if wf.get("last_tick_duration_ns") is not None:
                events += apply(
                    TickEvent(
                        tick=tick,
                        logical_time=wf.get("logical_time"),
                        duration_ns=int(wf["last_tick_duration_ns"]),
                        end_ns=end_ns,
                    )
                )
            self._ticks = ticks
        state = wf.get("state")
        if isinstance(state, str) and state in RUN_STATES and state != self.record.state:
            state = cast(RunState, state)
            self.record.state = state
            error = wf.get("last_error") if state == "failed" else None
            events += apply(RunStateEvent(state=state, at=_now(), error=error))
        events += apply(StatusEvent(snapshot=snapshot))
        return events

    async def stop(self) -> None:
        await self.attachment.request("POST", f"/v0/runs/{self.remote_id}/stop", json={})


class Attachment:
    def __init__(self, registry: AttachmentRegistry, address: str, token: str | None) -> None:
        self.registry, self.address, self.token = registry, address.rstrip("/"), token
        self.id = f"attach-{secrets.token_hex(4)}"
        self.runs: dict[RemoteKey, AttachedRun] = {}
        self._skipped: set[RemoteKey] = set()
        self.error: str | None = None
        self._task: asyncio.Task[None] | None = None
        self._failures = 0
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        self.client = httpx.AsyncClient(
            base_url=self.address, headers=headers, timeout=5.0, transport=registry.transport
        )

    def run_ids(self) -> list[str]:
        return [r.record.id for r in self.runs.values()]

    def to_dict(self) -> dict[str, Any]:
        return {"id": self.id, "address": self.address, "runs": self.run_ids(), "error": self.error}

    async def request(self, method: str, path: str, **kwargs: Any) -> Any:
        response = await self.client.request(method, path, **kwargs)
        if response.status_code >= 400:
            message = f"{method} {path}: HTTP {response.status_code} {response.text[:200]}"
            raise AttachError(message, response.status_code)
        return response.json() if response.content else None

    async def poll_once(self) -> bool:
        """Poll the server once; False (with `error` set) if it could not be reached."""
        listed: set[RemoteKey] = set()
        try:
            entries = (await self.request("GET", "/v0/runs") or {}).get("runs") or []
            for entry in entries:
                key = _remote_key(entry)
                listed.add(key)
                if key in self.runs or key in self._skipped:
                    continue
                if entry.get("state") in FINISHED and not self.registry.adopt_finished:
                    self._skipped.add(key)  # finished before we attached: not ours to replay
                    continue
                self._adopt(key, entry)
        except (httpx.HTTPError, AttachError, ValueError) as exc:
            self.error = str(exc) or type(exc).__name__
            self._failures += 1
            if self._failures >= self.registry.lost_after:
                self._close_runs(
                    {
                        "name": "DISCONNECTED",
                        "message": f"{self.address} stopped answering "
                        f"({self.error}); the end of the run was not seen",
                    }
                )
            return False
        self.error = None
        self._failures = 0
        for key, run in list(self.runs.items()):
            if run.done.is_set():
                continue
            if key not in listed:  # deleted, or the server restarted and its id names another run
                self._close_gone(run)
                continue
            try:
                await self._follow(run)
            except AttachError as exc:
                if exc.status == 404:  # the server no longer has it (`serve` deleted it)
                    self._close_gone(run)
            except (httpx.HTTPError, ValueError):
                pass  # transient; the listing decides whether the server is gone
        return True

    def _close_runs(self, error: dict[str, Any]) -> None:
        """Stop following every unfinished run (the server is gone, or we detached)."""
        for run in self.runs.values():
            if not run.done.is_set():
                self._close_run(run, error)

    def _close_gone(self, run: AttachedRun) -> None:
        message = f"{self.address} no longer has run {run.remote_id}"
        self._close_run(run, {"name": "GONE", "message": message})

    def _close_run(self, run: AttachedRun, error: dict[str, Any]) -> None:
        hub = self.registry.manager.hub
        hub.publish(
            run.record.id,
            run.timeline.apply(RunStateEvent(state="stopped", at=_now(), error=error)),
        )
        run.record.state, run.record.error = "stopped", error
        run.record.finished_at = _now()
        self.registry.store.save(run.record)
        run.done.set()
        hub.close_run(run.record.id)

    def _adopt(self, key: RemoteKey, entry: dict[str, Any]) -> None:
        rid = key[0]
        host = urlsplit(self.address).netloc or self.address
        workflow = entry.get("workflow")
        name = (workflow or {}).get("name") or entry.get("configuration") or "run"
        record = self.registry.store.create(
            name=f"{name} (attached {host} #{rid})",
            source="attached",
            config=str(entry.get("configuration") or ""),
            workflow=workflow,
            state="running",
            started_at=entry.get("created_at") or _now(),
        )
        run = AttachedRun(self, rid, record)
        self.runs[key] = run
        self.registry.manager.adopt(run)

    async def _follow(self, run: AttachedRun) -> None:
        snapshot = await self.request("GET", f"/v0/runs/{run.remote_id}")
        events = run.apply_status(snapshot)
        paths = run.record.paths()
        with paths.status_history.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(snapshot) + "\n")
        paths.status.write_text(json.dumps(snapshot))
        hub = self.registry.manager.hub
        hub.publish(run.record.id, events)
        if run.timeline.state in FINISHED:
            run.record.state = run.timeline.state  # type: ignore[assignment]
            run.record.finished_at = _now()
            run.record.error = run.timeline.error
            self.registry.store.save(run.record)
            run.done.set()
            hub.close_run(run.record.id)

    def start(self) -> None:
        self._task = asyncio.get_running_loop().create_task(self._loop(), name=self.id)

    async def _loop(self) -> None:
        while True:
            await self.poll_once()
            await asyncio.sleep(self.registry.poll_s)

    async def close(self) -> None:
        if self._task is not None:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
        self._close_runs({"name": "DETACHED", "message": f"detached from {self.address}"})
        await self.client.aclose()


class AttachmentRegistry:
    def __init__(
        self,
        store: RunStore,
        manager: RunManager,
        transport: httpx.AsyncBaseTransport | None = None,
        poll_s: float = POLL_S,
        adopt_finished: bool = False,
        lost_after: int = LOST_AFTER,
    ) -> None:
        self.store, self.manager, self.transport = store, manager, transport
        self.poll_s, self.adopt_finished, self.lost_after = poll_s, adopt_finished, lost_after
        self._attachments: dict[str, Attachment] = {}

    async def attach(self, address: str, token: str | None, follow: bool = True) -> Attachment:
        parts = urlsplit(address)
        if parts.scheme not in ("http", "https") or not parts.netloc:
            raise AttachError(f"not an http(s) address: {address!r}")
        attachment = Attachment(self, address, token)
        self._attachments[attachment.id] = attachment
        await attachment.poll_once()
        if follow:
            attachment.start()
        return attachment

    def list(self) -> list[Attachment]:
        return list(self._attachments.values())

    async def detach(self, attachment_id: str) -> bool:
        attachment = self._attachments.pop(attachment_id, None)
        if attachment is None:
            return False
        await attachment.close()
        return True

    async def close(self) -> None:
        for attachment_id in list(self._attachments):
            await self.detach(attachment_id)

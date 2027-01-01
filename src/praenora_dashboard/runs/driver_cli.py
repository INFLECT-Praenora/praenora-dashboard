"""Run a workflow with the `praenora` CLI and follow the files it writes."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import signal
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from praenora_dashboard.runs.events import MessageEvent, RunStateEvent, StatusEvent, TimingsEvent
from praenora_dashboard.runs.hub import EventHub
from praenora_dashboard.runs.ingest.logs import events_from_log, parse_log_line
from praenora_dashboard.runs.ingest.messages import read_outputs
from praenora_dashboard.runs.ingest.timings import parse_timings
from praenora_dashboard.runs.ingest.trace import TraceReader
from praenora_dashboard.runs.models import RunOverrides, RunPaths, RunRecord
from praenora_dashboard.runs.tail import DocumentWatcher, LineTailer
from praenora_dashboard.runs.timeline import FINISHED, RunTimeline
from praenora_dashboard.runtimes.models import RuntimeEntry

POLL_S = 0.1
STOP_GRACE_S = 15.0
EXIT_STOPPED = 130


def build_run_argv(
    runtime: RuntimeEntry,
    config: Path,
    search: list[str],
    paths: RunPaths,
    overrides: RunOverrides,
) -> list[str]:
    """The command line of a run. Its paths are absolute, as the run may start elsewhere than the
    server's working directory (`config` and `search` are resolved by their makers)."""
    caps = runtime.info.capabilities if runtime.info else None
    argv = [
        runtime.binary, "run", str(config), *search,
        "--output-dir", str(paths.out.absolute()),
        "--status-file", str(paths.status.absolute()),
        "--log-level", "debug", "--log-format", "json",
        "--log-file", str(paths.log.absolute()),
        "--json",
    ]  # fmt: skip
    if overrides.trace_messages:
        argv.append("--trace")
    if overrides.trace_timings and caps is not None and caps.trace_timings:
        argv.append("--trace-timings")
    if overrides.ticks is not None:
        argv += ["--ticks", str(overrides.ticks)]
    if overrides.seed is not None:
        argv += ["--seed", str(overrides.seed)]
    if overrides.isolation is not None:
        argv += ["--isolation", overrides.isolation]
    return argv


def _now() -> str:
    return datetime.now(UTC).isoformat()


class LiveRun:
    """One running `praenora run` process and the timeline its files build."""

    owned = True  # launched here: shutting the dashboard down stops it

    def __init__(
        self,
        record: RunRecord,
        argv: list[str],
        timeline: RunTimeline,
        hub: EventHub,
        on_update: Callable[[RunRecord], Awaitable[None] | None],
    ) -> None:
        self.record = record
        self.argv = argv
        self.timeline = timeline
        self.hub = hub
        self.on_update = on_update
        self.paths = record.paths()
        self.process: asyncio.subprocess.Process | None = None
        self.done = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._log = LineTailer(self.paths.log)
        self._trace = TraceReader(self.paths.trace)
        self._status = DocumentWatcher(self.paths.status)
        self._stop_requested = False
        self.malformed_logs = 0

    async def start(self) -> None:
        (self.paths.root / "argv.json").write_text(json.dumps(self.argv, indent=1))
        stdout = self.paths.stdout.open("wb")
        stderr = self.paths.stderr.open("wb")
        try:
            self.process = await asyncio.create_subprocess_exec(
                *self.argv,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=stdout,
                stderr=stderr,
                cwd=self.record.cwd or self.paths.root,
                start_new_session=True,
            )
        finally:
            stdout.close()
            stderr.close()
        self.record.state, self.record.started_at = "starting", _now()
        await self._notify()
        self._task = asyncio.create_task(self._follow(), name=f"run-{self.record.id}")

    async def stop(self) -> None:
        if self.process is None or self.process.returncode is not None:
            return
        self._stop_requested = True
        with contextlib.suppress(ProcessLookupError):
            self.process.send_signal(signal.SIGINT)
        asyncio.get_running_loop().call_later(STOP_GRACE_S, self._kill)

    def _kill(self) -> None:
        if self.process is not None and self.process.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(self.process.pid, signal.SIGKILL)

    async def _notify(self) -> None:
        result = self.on_update(self.record)
        if result is not None:
            await result

    @property
    def malformed(self) -> int:
        """Records skipped because they could not be parsed."""
        return self.malformed_logs + self._trace.malformed

    def _read(self) -> list[Any]:
        """The events in what the run wrote since the last read. Blocking file I/O and parsing:
        the follower runs it in a thread. A record that cannot be parsed is skipped and counted.
        Files that are links to outside the run's directory are not read, now or in replay."""
        events: list[Any] = []
        paths = self.paths
        index = len(self.timeline.records)
        for line in self._log.read_lines() if paths.holds(paths.log) else []:
            try:
                record = parse_log_line(line, index)
                if record is None:
                    continue
                parsed = events_from_log(record)
            except (ValueError, TypeError, KeyError, AttributeError):
                self.malformed_logs += 1
                continue
            index += 1
            events += parsed
        if paths.holds(paths.trace):
            events += [MessageEvent(entry=entry) for entry in self._trace.read_new()]
        snapshot = self._status.poll() if paths.holds(paths.status) else None
        if snapshot is not None:
            with paths.status_history.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(snapshot) + "\n")
            events.append(StatusEvent(snapshot=snapshot))
        return events

    def _apply(self, events: list[Any]) -> list[Any]:
        published: list[Any] = []
        for event in events:
            published += self.timeline.apply(event)
        return published

    def _drain(self) -> list[Any]:
        return self._apply(self._read())

    async def _follow(self) -> None:
        assert self.process is not None
        last_state = self.record.state
        try:
            while self.process.returncode is None:
                events = await asyncio.to_thread(self._read)
                self.hub.publish(self.record.id, self._apply(events))
                if self.timeline.state != last_state and self.timeline.state not in FINISHED:
                    last_state = self.record.state = self.timeline.state
                    await self._notify()
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(self.process.wait(), POLL_S)
            published = self._apply(await asyncio.to_thread(self._read))
            if not self.timeline.entries:  # no message trace: the recorded outputs, then
                outputs = await asyncio.to_thread(read_outputs, self.paths)
                published += self._apply([MessageEvent(entry=entry) for entry in outputs])
            published += self._finish()
            self.hub.publish(self.record.id, published)
            await self._notify()
        except Exception as exc:  # a dashboard bug must not leave the process running unwatched
            self._kill()
            self.record.state, self.record.finished_at = "failed", _now()
            self.record.error = {
                "name": "INTERNAL",
                "message": f"the dashboard stopped following this run: {exc!r}",
            }
            with contextlib.suppress(Exception):
                event = RunStateEvent(
                    state="failed", at=self.record.finished_at, error=self.record.error
                )
                self.hub.publish(self.record.id, self.timeline.apply(event))
                await self._notify()
        finally:
            self.done.set()
            self.hub.close_run(self.record.id)

    def _finish(self) -> list[Any]:
        assert self.process is not None
        code = self.process.returncode
        record = self.record
        record.exit_code = code
        record.finished_at = _now()
        doc = _read_json(self.paths.stdout)
        published: list[Any] = []
        if isinstance(doc, dict) and doc.get("ok") is True:
            result = doc.get("result") or {}
            record.state = str(result.get("state", "completed"))
            record.fingerprint = result.get("fingerprint")
        else:
            error = (doc or {}).get("error") if isinstance(doc, dict) else None
            if isinstance(doc, dict) and doc.get("diagnostics"):
                error = {**(error or {}), "diagnostics": doc["diagnostics"]}
            if error is None:
                tail = _tail(self.paths.stderr)
                error = {
                    "name": "EXITED",
                    "message": f"praenora exited with {code}",
                    "stderr": tail,
                }
            record.error = error
            stopped = code == EXIT_STOPPED or (self._stop_requested and code in (-2, -9))
            record.state = "stopped" if stopped else "failed"
        holds = self.paths.holds
        run_record = _read_json(self.paths.record) if holds(self.paths.record) else None
        if run_record:
            record.fingerprint = record.fingerprint or run_record.get("fingerprint")
            wf = (run_record.get("reproducibility") or {}).get("workflow") or {}
            if wf:
                record.workflow = {"name": wf.get("name"), "version": wf.get("version")}
        if holds(self.paths.timings):
            try:
                spans = len(parse_timings(self.paths.timings.read_text()).spans)
                published += self.timeline.apply(TimingsEvent(spans=spans))
            except (ValueError, OSError):
                pass
        if self.timeline.state != record.state:
            event = RunStateEvent(state=record.state, at=record.finished_at, error=record.error)  # type: ignore[arg-type]
            published += self.timeline.apply(event)
        return published


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def _tail(path: Path, limit: int = 4000) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")[-limit:]
    except OSError:
        return ""

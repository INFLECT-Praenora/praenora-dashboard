"""Runs: launch, stop, import, and everything recorded about them."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from praenora_dashboard.api.deps import get_services
from praenora_dashboard.runs.events import TraceIndexEntry
from praenora_dashboard.runs.ingest.messages import read_message, read_messages
from praenora_dashboard.runs.ingest.timings import TimingProfile, parse_timings
from praenora_dashboard.runs.manager import RunRequest
from praenora_dashboard.runs.models import RunPaths, RunRecord
from praenora_dashboard.runs.timeline import RunTimeline, streams_document
from praenora_dashboard.services import Services
from praenora_dashboard.workspaces.models import WorkflowGraph

router = APIRouter()


class ImportBody(BaseModel):
    path: str
    name: str | None = None


class MessageDataBody(BaseModel):
    idx: list[int] = Field(max_length=5000)


def view(s: Services, record: RunRecord) -> dict[str, Any]:
    """A run as the client gets it. `linked_outside`: files of an imported run that are not read."""
    linked = record.paths().linked_outside() if record.source == "imported" else []
    live = record.id in s.manager.live
    return {**record.model_dump(mode="json"), "live": live, "linked_outside": linked}


def run_file(path: Path, paths: RunPaths, missing: str) -> Path:
    """`path`, if the run has this file: not found without it or if it cannot be read, refused if
    it is a link to outside the run's directory."""
    if not paths.holds(path):
        if os.path.isfile(path):
            paths.confined(path)
        raise HTTPException(404, missing)
    return path


@router.get("/runs")
def list_runs(s: Services = Depends(get_services)) -> list[dict[str, Any]]:
    return [view(s, r) for r in s.runs.list()]


@router.post("/runs", status_code=201)
async def start_run(body: RunRequest, s: Services = Depends(get_services)) -> dict[str, Any]:
    return view(s, await s.manager.start(body))


@router.post("/runs/import", status_code=201)
def import_run(body: ImportBody, s: Services = Depends(get_services)) -> dict[str, Any]:
    path = s.check_registrable(Path(body.path))
    return view(s, s.runs.import_dir(path, body.name))


@router.get("/runs/{run_id}")
def get_run(run_id: str, s: Services = Depends(get_services)) -> dict[str, Any]:
    return view(s, s.runs.require(run_id))


@router.delete("/runs/{run_id}", status_code=204)
def delete_run(run_id: str, s: Services = Depends(get_services)) -> Response:
    s.runs.require(run_id)
    s.manager.delete(run_id)
    return Response(status_code=204)


@router.post("/runs/{run_id}/stop", status_code=202)
async def stop_run(run_id: str, s: Services = Depends(get_services)) -> dict[str, Any]:
    return view(s, await s.manager.stop(run_id))


@router.get("/runs/{run_id}/graph")
def run_graph(run_id: str, s: Services = Depends(get_services)) -> WorkflowGraph:
    graph = s.manager.graph(run_id)
    if graph is None:
        raise HTTPException(404, f"run {run_id} has no workflow graph")
    return graph


# The timeline endpoints are `async`: a followed run's timeline is read on the event loop, which
# changes it (`RunManager.read_timeline`).


@router.get("/runs/{run_id}/timeline")
async def timeline(run_id: str, s: Services = Depends(get_services)) -> dict[str, Any]:
    return await s.manager.read_timeline(run_id, RunTimeline.to_summary)


@router.get("/runs/{run_id}/status-history")
def status_history(run_id: str, s: Services = Depends(get_services)) -> list[dict[str, Any]]:
    path = s.runs.require(run_id).paths().status_history
    if not path.is_file():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


@router.get("/runs/{run_id}/record")
def run_record(run_id: str, s: Services = Depends(get_services)) -> dict[str, Any]:
    paths, missing = s.runs.require(run_id).paths(), f"run {run_id} has no run record"
    path = run_file(paths.record, paths, missing)
    try:
        return json.loads(path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(404, missing) from exc


@router.get("/runs/{run_id}/logs")
async def logs(
    run_id: str,
    tick: int | None = None,
    level: str | None = None,
    step: str | None = None,
    offset: int = 0,
    limit: int = 500,
    tail: bool = False,
    s: Services = Depends(get_services),
) -> dict[str, Any]:
    def read(timeline: RunTimeline) -> dict[str, Any]:
        total, records = timeline.logs(tick, level, step, offset, min(limit, 5000), tail)
        return {"total": total, "records": [r.model_dump() for r in records]}

    return await s.manager.read_timeline(run_id, read)


@router.get("/runs/{run_id}/messages")
async def messages(
    run_id: str,
    tick: int | None = None,
    step: str | None = None,
    s: Services = Depends(get_services),
) -> list[dict[str, Any]]:
    return await s.manager.read_timeline(
        run_id, lambda timeline: [e.model_dump() for e in timeline.messages(tick, step)]
    )


@router.get("/runs/{run_id}/messages/{idx}")
async def message(run_id: str, idx: int, s: Services = Depends(get_services)) -> dict[str, Any]:
    entries = await s.manager.read_timeline(run_id, lambda timeline: timeline.entries)
    if not 0 <= idx < len(entries):
        raise HTTPException(404, f"run {run_id} has no message {idx}")
    entry = entries[idx]
    return await asyncio.to_thread(lambda: read_message(s.runs.require(run_id).paths(), entry))


@router.get("/runs/{run_id}/streams")
async def message_streams(
    run_id: str, after: int = 0, s: Services = Depends(get_services)
) -> Response:
    found = await s.manager.read_timeline(run_id, lambda t: t.stream_entries(max(0, after)))
    answer = await asyncio.to_thread(lambda: json.dumps(streams_document(*found)))
    return Response(answer, media_type="application/json")


@router.post("/runs/{run_id}/message-data")
async def message_data(
    run_id: str, body: MessageDataBody, s: Services = Depends(get_services)
) -> Response:
    """The data of several messages, long strings cut: as many as fit in one answer; `left` are
    the ones to ask for next."""

    def find(timeline: RunTimeline) -> list[TraceIndexEntry]:
        entries = timeline.entries
        for idx in body.idx:
            if not 0 <= idx < len(entries):
                raise HTTPException(404, f"run {run_id} has no message {idx}")
        return [entries[idx] for idx in body.idx]

    entries = await s.manager.read_timeline(run_id, find)
    paths = s.runs.require(run_id).paths()

    def answer() -> bytes:
        messages, count = read_messages(paths, entries)
        return json.dumps({"messages": messages, "left": body.idx[count:]}).encode()

    return Response(await asyncio.to_thread(answer), media_type="application/json")


def timings_path(run_id: str, s: Services) -> Path:
    paths = s.runs.require(run_id).paths()
    return run_file(paths.timings, paths, f"run {run_id} has no timing profile")


@router.get("/runs/{run_id}/timings")
def timings(run_id: str, s: Services = Depends(get_services)) -> TimingProfile:
    return parse_timings(timings_path(run_id, s).read_text())


@router.get("/runs/{run_id}/files/timings.json")
def timings_file(run_id: str, s: Services = Depends(get_services)) -> FileResponse:
    path = timings_path(run_id, s)
    return FileResponse(path, media_type="application/json", filename=f"{run_id}-timings.json")

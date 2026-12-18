"""Workspaces: configuration directories, their configurations and workflow graphs."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field

from praenora_dashboard.api.deps import get_services
from praenora_dashboard.paths import confine
from praenora_dashboard.runtimes.cli import RuntimeCli
from praenora_dashboard.services import Services
from praenora_dashboard.workspaces.graph import build_graph, workspace_search_args
from praenora_dashboard.workspaces.models import RunCwd, WorkflowGraph, Workspace
from praenora_dashboard.workspaces.registry import discover_configs

router = APIRouter()


class WorkspaceBody(BaseModel):
    name: str
    root: str
    module_paths: list[str] = Field(default_factory=list)
    provider_paths: list[str] = Field(default_factory=list)
    catalog_paths: list[str] = Field(default_factory=list)
    run_cwd: RunCwd = "run"


class ValidateBody(BaseModel):
    config: str
    runtime_id: str


def _workspace(s: Services, body: WorkspaceBody, id: str = "") -> Workspace:
    root = s.check_registrable(Path(body.root))
    if not root.is_dir():
        raise FileNotFoundError(f"{root} is not a directory")
    for path in (*body.module_paths, *body.provider_paths, *body.catalog_paths):
        s.check_registrable(root / Path(path).expanduser())  # as Workspace.resolved resolves it
    return Workspace(id=id, **{**body.model_dump(), "root": str(root)})


@router.get("/workspaces")
def list_workspaces(s: Services = Depends(get_services)) -> list[Workspace]:
    return s.workspaces.list()


@router.post("/workspaces", status_code=201)
def create_workspace(body: WorkspaceBody, s: Services = Depends(get_services)) -> Workspace:
    return s.workspaces.create(_workspace(s, body))


@router.put("/workspaces/{ws_id}")
def update_workspace(
    ws_id: str, body: WorkspaceBody, s: Services = Depends(get_services)
) -> Workspace:
    return s.workspaces.update(_workspace(s, body, ws_id))


@router.delete("/workspaces/{ws_id}", status_code=204)
def delete_workspace(ws_id: str, s: Services = Depends(get_services)) -> Response:
    s.workspaces.require(ws_id)
    s.workspaces.delete(ws_id)
    return Response(status_code=204)


@router.get("/workspaces/{ws_id}/configs")
async def configs(ws_id: str, s: Services = Depends(get_services)) -> list[dict[str, Any]]:
    ws = s.workspaces.require(ws_id)
    return await asyncio.to_thread(discover_configs, Path(ws.root))


def _config(ws: Workspace, config: str) -> Path:
    return confine(Path(ws.root) / config, [Path(ws.root)])


@router.get("/workspaces/{ws_id}/graph")
async def graph(
    ws_id: str, config: str, runtime_id: str, s: Services = Depends(get_services)
) -> WorkflowGraph:
    ws = s.workspaces.require(ws_id)
    _config(ws, config)
    runtime = await s.runtimes.ensure_fresh(runtime_id)
    return await build_graph(RuntimeCli(Path(runtime.binary)), ws, config)


@router.post("/workspaces/{ws_id}/validate")
async def validate(
    ws_id: str, body: ValidateBody, s: Services = Depends(get_services)
) -> dict[str, Any]:
    ws = s.workspaces.require(ws_id)
    path = _config(ws, body.config)
    runtime = await s.runtimes.ensure_fresh(body.runtime_id)
    cli = RuntimeCli(Path(runtime.binary))
    return await cli.run_json("validate", str(path), *workspace_search_args(ws))

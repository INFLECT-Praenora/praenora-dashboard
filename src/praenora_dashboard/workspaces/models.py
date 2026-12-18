"""Workspaces and workflow graphs."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

RunCwd = Literal["run", "config"]
"""Where a workspace's runs start: in their run directory, or in their configuration's."""


class Workspace(BaseModel):
    """A directory of workflow configurations and the search paths their runs need."""

    id: str
    name: str
    root: str
    module_paths: list[str] = Field(default_factory=list)
    provider_paths: list[str] = Field(default_factory=list)
    catalog_paths: list[str] = Field(default_factory=list)
    run_cwd: RunCwd = "run"

    def resolved(self, paths: list[str]) -> list[str]:
        root = Path(self.root).expanduser()
        return [str((root / Path(p).expanduser()).resolve()) for p in paths]

    def config_path(self, config: str) -> Path:
        return (Path(self.root).expanduser() / config).resolve()


class WorkspaceBody(BaseModel):
    """A workspace to register or change: its search paths are relative to its root."""

    name: str
    root: str
    module_paths: list[str] = Field(default_factory=list)
    provider_paths: list[str] = Field(default_factory=list)
    catalog_paths: list[str] = Field(default_factory=list)
    run_cwd: RunCwd = "run"


class Port(BaseModel):
    name: str
    type: str | None = None
    type_version: str | None = None
    required: bool | None = None


class GraphNode(BaseModel):
    id: str
    kind: Literal["input", "step", "output"]
    label: str
    capability: str | None = None
    module: str | None = None
    ports_in: list[Port] = Field(default_factory=list)
    ports_out: list[Port] = Field(default_factory=list)


class GraphEdge(BaseModel):
    id: str
    source: str
    source_port: str
    target: str
    target_port: str
    type: str | None = None
    type_version: str | None = None
    delay: int = 0


class WorkflowGraph(BaseModel):
    workflow: dict[str, str]
    summary: str | None = None
    schedule: list[str]
    nodes: list[GraphNode]
    edges: list[GraphEdge]

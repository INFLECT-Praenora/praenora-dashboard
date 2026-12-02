"""Workspace registry and discovery of workflow configurations."""

from __future__ import annotations

import os
import re
import uuid
from pathlib import Path
from typing import Any

import yaml

from praenora_dashboard.db import Database
from praenora_dashboard.workspaces.models import Workspace

COLLECTION = "workspaces"
MAX_DEPTH = 4
MAX_BYTES = 1 << 20
SKIP_DIRS = {"node_modules", "CMakeFiles", "_deps", "__pycache__"}


class WorkspaceNotFound(LookupError):
    pass


def discover_configs(root: Path, max_depth: int = MAX_DEPTH) -> list[dict[str, Any]]:
    """Every `kind: workflow-config` YAML under root, relative paths with `/`, sorted."""
    root = root.expanduser().resolve()
    found: list[dict[str, Any]] = []
    for dirpath, dirnames, filenames in os.walk(root):
        depth = len(Path(dirpath).relative_to(root).parts)
        dirnames[:] = sorted(
            d
            for d in dirnames
            if not d.startswith(".") and d not in SKIP_DIRS and depth < max_depth
        )
        for filename in sorted(filenames):
            if not filename.endswith((".yaml", ".yml")):
                continue
            path = Path(dirpath) / filename
            doc = read_config(path)
            if doc is not None:
                found.append(
                    {"path": path.relative_to(root).as_posix(), "workflow": doc.get("workflow")}
                )
    return sorted(found, key=lambda c: c["path"])


def read_config(path: Path) -> dict[str, Any] | None:
    try:
        if path.stat().st_size > MAX_BYTES:
            return None
        doc = yaml.safe_load(path.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError, UnicodeDecodeError):
        return None
    return doc if isinstance(doc, dict) and doc.get("kind") == "workflow-config" else None


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "workspace"


class WorkspaceRegistry:
    def __init__(self, db: Database) -> None:
        self.db = db

    def list(self) -> list[Workspace]:
        return [Workspace.model_validate(d) for d in self.db.all(COLLECTION)]

    def get(self, id: str) -> Workspace | None:
        doc = self.db.get(COLLECTION, id)
        return None if doc is None else Workspace.model_validate(doc)

    def require(self, id: str) -> Workspace:
        ws = self.get(id)
        if ws is None:
            raise WorkspaceNotFound(f"no workspace {id}")
        return ws

    def create(self, ws: Workspace) -> Workspace:
        ws = ws.model_copy(update={"id": f"{slug(ws.name)}-{uuid.uuid4().hex[:6]}"})
        self.db.put(COLLECTION, ws.id, ws.model_dump())
        return ws

    def update(self, ws: Workspace) -> Workspace:
        self.require(ws.id)
        self.db.put(COLLECTION, ws.id, ws.model_dump())
        return ws

    def delete(self, id: str) -> bool:
        return self.db.delete(COLLECTION, id)

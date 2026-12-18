"""The runtimes and workspaces of a preload file (`serve --preload`), registered at start when
absent."""

from __future__ import annotations

import logging
import tomllib
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from praenora_dashboard.runtimes.models import LocalRuntime
from praenora_dashboard.runtimes.registry import find_binary
from praenora_dashboard.services import Services
from praenora_dashboard.workspaces.models import Workspace, WorkspaceBody

log = logging.getLogger("uvicorn.error")  # the server's own log, which `serve` shows


class PreloadError(Exception):
    """A preload file that can't be read, or an entry of it that can't be registered."""


class PreloadRuntime(LocalRuntime):
    model_config = ConfigDict(extra="forbid")  # a misspelt field is an error, not ignored


class PreloadWorkspace(WorkspaceBody):
    model_config = ConfigDict(extra="forbid")


class Preload(BaseModel):
    """A preload file: its `[[runtime]]` and `[[workspace]]` tables."""

    model_config = ConfigDict(extra="forbid")

    runtime: list[PreloadRuntime] = Field(default_factory=list)
    workspace: list[PreloadWorkspace] = Field(default_factory=list)


def _where(loc: tuple[int | str, ...]) -> str:
    """Where a validation error is: `[[workspace]] 2: field` for an entry's."""
    if len(loc) > 1 and isinstance(loc[1], int):
        entry = f"[[{loc[0]}]] {loc[1] + 1}"
        return f"{entry}: {'.'.join(map(str, loc[2:]))}" if len(loc) > 2 else entry
    return ".".join(map(str, loc))


def read_preload(path: Path) -> Preload:
    """The preload file at `path`, with relative runtime paths and workspace roots resolved
    against its directory (a workspace's search paths stay relative to its root)."""
    try:
        doc: dict[str, Any] = tomllib.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise PreloadError(f"preload file {path}: {exc.strerror or exc}") from exc
    except (UnicodeDecodeError, tomllib.TOMLDecodeError) as exc:
        raise PreloadError(f"preload file {path}: not valid TOML: {exc}") from exc
    try:
        preload = Preload.model_validate(doc)
    except ValidationError as exc:
        errors = "; ".join(f"{_where(e['loc'])}: {e['msg']}" for e in exc.errors())
        raise PreloadError(f"preload file {path}: {errors}") from exc
    base = path.expanduser().resolve().parent
    return Preload(
        runtime=[
            r.model_copy(update={"path": str(base / Path(r.path).expanduser())})
            for r in preload.runtime
        ],
        workspace=[
            w.model_copy(update={"root": str(base / Path(w.root).expanduser())})
            for w in preload.workspace
        ],
    )


@contextmanager
def _entry(path: Path, entry: str) -> Generator[None]:
    try:
        yield
    except (OSError, LookupError) as exc:  # not allowed, not found, not a directory
        raise PreloadError(f"preload file {path}: {entry}: {exc}") from exc


async def preload(s: Services, path: Path) -> None:
    """Register the runtimes and workspaces of the preload file at `path` that are absent, as
    the API registers them. Each is checked before any is registered.

    A runtime is present when one has its root, a workspace when one has its root: those are
    left as they are, and nothing the file doesn't name is removed."""
    file = read_preload(path)
    runtimes: list[tuple[str, Path, Path, str | None]] = []
    for n, rt in enumerate(file.runtime, 1):
        entry = f"[[runtime]] {n} (path = {rt.path!r})"
        with _entry(path, entry):
            checked = s.check_registrable(Path(rt.path))
            runtimes.append((entry, checked, find_binary(checked).parent.parent, rt.name))
    workspaces: list[Workspace] = []
    for n, body in enumerate(file.workspace, 1):
        entry = f"[[workspace]] {n} (root = {body.root!r})"
        with _entry(path, entry):
            workspaces.append(s.check_workspace(body))

    for entry, checked, root, name in runtimes:
        present = next((e for e in s.runtimes.list() if Path(e.root).resolve() == root), None)
        if present is not None:
            log.info("preload: runtime %s already present as %s", root, present.id)
            continue
        with _entry(path, entry):
            added = await s.runtimes.add_local(checked, name)
        level = logging.INFO if added.status == "ok" else logging.WARNING
        log.log(level, "preload: registered runtime %s as %s (%s)", root, added.id, added.status)
    for ws in workspaces:
        root = Path(ws.root)
        present = next(
            (w for w in s.workspaces.list() if Path(w.root).expanduser().resolve() == root), None
        )
        if present is not None:
            log.info("preload: workspace %s already present as %s", root, present.id)
            continue
        log.info("preload: registered workspace %s as %s", root, s.workspaces.create(ws).id)

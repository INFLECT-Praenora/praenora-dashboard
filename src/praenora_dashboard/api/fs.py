"""Folder browsing for the path fields: the names of a server directory's subfolders.

This is the one place the server looks outside the registered roots, so it lists folder names
only, never file names or contents, and stays inside the allowed roots when the server has any.
"""

from __future__ import annotations

import os
from pathlib import Path

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from praenora_dashboard.api.deps import get_services
from praenora_dashboard.paths import PathNotAllowed
from praenora_dashboard.services import Services

router = APIRouter()


class DirEntry(BaseModel):
    name: str
    path: str


class DirListing(BaseModel):
    path: str
    parent: str | None
    dirs: list[DirEntry]
    relative: str | None
    """`path` relative to the request's `base` (with `/`), when it lies under it."""


def _start(path: str, base: str, roots: list[Path]) -> Path:
    """The folder asked for: a relative path is taken from `base`, else from the working
    directory (as registering a path does); no path is home or the first allowed root."""
    if not path:
        return roots[0] if roots else Path.home()
    p = Path(path).expanduser()
    return Path(base).expanduser() / p if base and not p.is_absolute() else p


def _resolve(p: Path) -> Path:
    """`p` made absolute with symbolic links resolved; a path that cannot be is a 400."""
    try:
        return p.expanduser().resolve()
    except (OSError, RuntimeError, ValueError) as exc:  # loops, NUL bytes
        raise FileNotFoundError(f"cannot open {p}: {exc}") from exc


def _is_folder(p: Path) -> bool:
    try:
        return p.is_dir()
    except OSError:  # unreadable parent, name too long, ...
        return False


def _inside(p: Path, allowed: list[Path]) -> bool:
    return not allowed or any(p.is_relative_to(r) for r in allowed)


def _listed(entry: os.DirEntry[str], hidden: bool, allowed: list[Path]) -> bool:
    """A subfolder to show: hidden ones on request; with allowed roots, not a link leading out."""
    try:
        if not entry.is_dir() or (entry.name.startswith(".") and not hidden):
            return False
        return not (allowed and entry.is_symlink()) or _inside(Path(entry.path).resolve(), allowed)
    except (OSError, RuntimeError):
        return False


def list_dirs(path: str, base: str, hidden: bool, roots: list[Path]) -> DirListing:
    """The subfolders of `path` or of its nearest existing ancestor directory."""
    requested = _start(path, base, roots)
    current = _resolve(requested)
    while not _is_folder(current) and current != current.parent:
        current = current.parent
    allowed = [_resolve(r) for r in roots]
    if not _inside(current, allowed):  # name what was asked for, not where it leads
        raise PathNotAllowed(f"{requested} is outside the allowed directories")
    try:
        with os.scandir(current) as it:
            names = [e.name for e in it if _listed(e, hidden, allowed)]
    except PermissionError as exc:
        raise PathNotAllowed(f"cannot read {current}") from exc
    parent = current.parent
    relative = None
    if base:
        b = _resolve(Path(base))
        if current.is_relative_to(b):
            relative = current.relative_to(b).as_posix()
    return DirListing(
        path=str(current),
        parent=str(parent) if parent != current and _inside(parent, allowed) else None,
        dirs=[DirEntry(name=n, path=str(current / n)) for n in sorted(names, key=str.casefold)],
        relative=relative,
    )


@router.get("/fs/dirs")
def dirs(
    path: str = "", base: str = "", hidden: bool = False, s: Services = Depends(get_services)
) -> DirListing:
    return list_dirs(path, base, hidden, s.settings.allowed_roots)

"""Keep file access inside the directories the operator registered."""

from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path


class PathNotAllowed(PermissionError):
    pass


def confine(path: Path, roots: Iterable[Path]) -> Path:
    """Resolve `path` (symbolic links included) and require it to lie under one of `roots`."""
    resolved = path.expanduser().resolve()
    for root in roots:
        if resolved.is_relative_to(root.expanduser().resolve()):
            return resolved
    raise PathNotAllowed(f"{path} is outside the allowed directories")

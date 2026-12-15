"""Runtimes the dashboard can run workflows on: release installs and local builds."""

from __future__ import annotations

import asyncio
import hashlib
import re
import subprocess
from datetime import UTC, datetime
from pathlib import Path

from praenora_dashboard.db import Database
from praenora_dashboard.runtimes.compat import Compat
from praenora_dashboard.runtimes.models import GitInfo, RuntimeEntry
from praenora_dashboard.runtimes.probe import ProbeError, probe_runtime

COLLECTION = "runtimes"
EXAMPLES = Path("share", "praenora", "examples", "workflows")  # under the root, from v0.3.0


class RuntimeNotFound(LookupError):
    pass


def now() -> str:
    return datetime.now(UTC).isoformat()


def find_binary(path: Path) -> Path:
    """Accept the binary itself, a build directory or an installation prefix."""
    path = path.expanduser().resolve()
    if path.is_file() and path.name.startswith("praenora"):
        return path
    for candidate in (path / "bin" / "praenora", path / "bin" / "praenora.exe"):
        if candidate.is_file():
            return candidate
    raise RuntimeNotFound(f"no bin/praenora under {path}")


def source_dir_of(root: Path) -> Path | None:
    cache = root / "CMakeCache.txt"
    if cache.is_file():
        match = re.search(r"^CMAKE_HOME_DIRECTORY:INTERNAL=(.+)$", cache.read_text(), re.MULTILINE)
        if match:
            return Path(match.group(1).strip())
    return None


def _git(source: Path, *args: str) -> str | None:
    done = subprocess.run(
        ["git", "-C", str(source), *args], capture_output=True, text=True, check=False
    )
    return done.stdout.strip() if done.returncode == 0 else None


def git_info(source: Path) -> GitInfo | None:
    commit = _git(source, "rev-parse", "HEAD")
    if commit is None:
        return None
    status = _git(source, "status", "--porcelain", "--untracked-files=no")
    return GitInfo(
        source_dir=str(source),
        commit=commit,
        branch=_git(source, "rev-parse", "--abbrev-ref", "HEAD"),
        describe=_git(source, "describe", "--tags", "--always"),
        dirty=bool(status),
    )


class RuntimeRegistry:
    def __init__(self, db: Database, compat: Compat) -> None:
        self.db = db
        self.compat = compat

    def list(self) -> list[RuntimeEntry]:
        return [RuntimeEntry.model_validate(d) for d in self.db.all(COLLECTION)]

    def get(self, id: str) -> RuntimeEntry | None:
        doc = self.db.get(COLLECTION, id)
        return None if doc is None else RuntimeEntry.model_validate(doc)

    def require(self, id: str) -> RuntimeEntry:
        entry = self.get(id)
        if entry is None:
            raise RuntimeNotFound(f"no runtime {id}")
        return entry

    def save(self, entry: RuntimeEntry) -> RuntimeEntry:
        self.db.put(COLLECTION, entry.id, entry.model_dump(mode="json"), now())
        return entry

    def remove(self, id: str) -> bool:
        return self.db.delete(COLLECTION, id)

    async def add_local(self, path: Path, name: str | None = None) -> RuntimeEntry:
        binary = find_binary(path)
        root = binary.parent.parent
        rid = "local-" + hashlib.sha256(str(root).encode()).hexdigest()[:10]
        entry = RuntimeEntry(
            id=rid, name=name or root.name, kind="local", binary=str(binary), root=str(root)
        )
        return self.save(await self._probe(entry))

    async def add_release(self, version: str, root: Path, platform: str) -> RuntimeEntry:
        binary = find_binary(root)
        entry = RuntimeEntry(
            id=f"release-{version}-{platform}",
            name=f"praenora {version}",
            kind="release",
            binary=str(binary),
            root=str(root),
        )
        return self.save(await self._probe(entry))

    async def refresh(self, id: str) -> RuntimeEntry:
        return self.save(await self._probe(self.require(id)))

    async def ensure_fresh(self, id: str) -> RuntimeEntry:
        entry = self.require(id)
        binary = Path(entry.binary)
        if not binary.is_file():
            entry.status, entry.error = "missing", f"{binary} no longer exists"
            return self.save(entry)
        if entry.status != "ok" or binary.stat().st_mtime != entry.binary_mtime:
            return await self.refresh(id)
        return entry

    async def _probe(self, entry: RuntimeEntry) -> RuntimeEntry:
        binary = Path(entry.binary)
        entry.probed_at = now()
        examples = Path(entry.root) / EXAMPLES
        entry.examples = str(examples) if examples.is_dir() else None
        if not binary.is_file():
            entry.status, entry.error = "missing", f"{binary} does not exist"
            return entry
        try:
            entry.info = await probe_runtime(binary)
        except ProbeError as exc:
            entry.status, entry.error = "error", str(exc)
            return entry
        entry.binary_mtime = binary.stat().st_mtime
        source = source_dir_of(Path(entry.root)) if entry.kind == "local" else None
        entry.git = await asyncio.to_thread(git_info, source) if source else None
        branch = entry.git.branch if entry.git else None
        entry.support = self.compat.support_level(entry.info, branch)
        entry.status, entry.error = "ok", None
        return entry

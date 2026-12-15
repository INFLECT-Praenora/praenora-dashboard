import subprocess
from pathlib import Path

import pytest

from praenora_dashboard.db import Database
from praenora_dashboard.runtimes.compat import COMPAT_FILE, Compat
from praenora_dashboard.runtimes.models import RuntimeInfo
from praenora_dashboard.runtimes.probe import probe_runtime
from praenora_dashboard.runtimes.registry import RuntimeNotFound, RuntimeRegistry


async def test_probe_v020(fake_runtime) -> None:
    info = await probe_runtime(fake_runtime("v0.2.0-estimate-predict"))
    assert info.version == "0.2.0"
    assert info.formats["status-snapshot"] == "0.1.0"
    caps = info.capabilities
    assert (caps.trace_messages, caps.status_file, caps.json_logs) == (True, True, True)
    assert (caps.trace_timings, caps.control_api, caps.serve) == (False, False, False)


async def test_probe_develop(fake_runtime) -> None:
    info = await probe_runtime(fake_runtime("develop-estimate-predict"))
    assert info.version == "0.2.0"
    assert (info.capabilities.trace_timings, info.capabilities.control_api) == (True, True)
    assert info.capabilities.serve is True


async def test_probe_v030(fake_runtime) -> None:
    info = await probe_runtime(fake_runtime("v0.3.0-estimate-predict"))
    assert info.version == "0.3.0"
    caps = info.capabilities
    assert (caps.trace_timings, caps.control_api, caps.serve) == (True, True, True)
    assert Compat.load(COMPAT_FILE).support_level(info) == "supported"


async def test_compat_levels(fake_runtime) -> None:
    compat = Compat.load(COMPAT_FILE)
    info = await probe_runtime(fake_runtime("develop-estimate-predict"))
    assert compat.support_level(info) == "supported"
    assert compat.support_level(info, branch="develop") == "supported"
    assert compat.support_level(info, branch="feature/x") == "experimental"
    newer = RuntimeInfo.model_validate(
        {**info.model_dump(), "formats": {**info.formats, "status-snapshot": "0.9.0"}}
    )
    assert compat.support_level(newer) == "unknown-format"


def registry(tmp_path: Path) -> RuntimeRegistry:
    db = Database(tmp_path / "db.sqlite")
    db.migrate()
    return RuntimeRegistry(db, Compat.load(COMPAT_FILE))


async def test_add_local_build_dir_persists(fake_runtime, tmp_path: Path) -> None:
    binary = fake_runtime("v0.2.0-estimate-predict")
    entry = await registry(tmp_path).add_local(binary.parent.parent, name="mine")
    assert (entry.kind, entry.name, entry.status, entry.support) == (
        "local",
        "mine",
        "ok",
        "supported",
    )
    assert entry.binary == str(binary)
    again = registry(tmp_path).get(entry.id)
    assert again is not None and again.info is not None and again.info.version == "0.2.0"
    assert [e.id for e in registry(tmp_path).list()] == [entry.id]


async def test_add_local_rejects_dir_without_binary(tmp_path: Path) -> None:
    with pytest.raises(RuntimeNotFound):
        await registry(tmp_path).add_local(tmp_path)


def git(cwd: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(cwd), *args], capture_output=True, text=True, check=True
    ).stdout.strip()


async def test_local_build_git_identity(fake_runtime, tmp_path: Path) -> None:
    source = tmp_path / "src"
    source.mkdir()
    git(source, "init", "-q", "-b", "develop")
    (source / "a.txt").write_text("a\n")
    git(source, "add", "a.txt")
    git(source, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "x")
    binary = fake_runtime("develop-estimate-predict")
    root = binary.parent.parent
    (root / "CMakeCache.txt").write_text(f"CMAKE_HOME_DIRECTORY:INTERNAL={source}\n")
    reg = registry(tmp_path)
    entry = await reg.add_local(root)
    assert entry.git is not None
    assert (entry.git.branch, entry.git.dirty) == ("develop", False)
    assert entry.git.commit == git(source, "rev-parse", "HEAD")
    assert "develop" in entry.label
    (source / "a.txt").write_text("b\n")
    refreshed = await reg.refresh(entry.id)
    assert refreshed.git is not None and refreshed.git.dirty is True


async def test_missing_binary_marks_runtime_missing(fake_runtime, tmp_path: Path) -> None:
    binary = fake_runtime("v0.2.0-estimate-predict")
    reg = registry(tmp_path)
    entry = await reg.add_local(binary)
    binary.unlink()
    fresh = await reg.ensure_fresh(entry.id)
    assert fresh.status == "missing"


async def test_a_runtime_with_examples_names_their_workflows(fake_runtime, tmp_path: Path) -> None:
    binary = fake_runtime()
    reg = registry(tmp_path)
    entry = await reg.add_local(binary)
    assert entry.examples is None
    workflows = binary.parent.parent / "share" / "praenora" / "examples" / "workflows"
    workflows.mkdir(parents=True)
    assert (await reg.refresh(entry.id)).examples == str(workflows.resolve())

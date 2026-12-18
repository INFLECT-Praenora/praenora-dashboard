from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import pytest

from tests.fakes.runtime import make_fake_runtime

FIXTURES = Path(__file__).parent / "fixtures" / "runs"
FIXTURE_NAMES = sorted(p.name for p in FIXTURES.iterdir() if p.is_dir())
# Fixtures of runtimes made before status timings and the timing profile (v0.2.0).
WITHOUT_TIMINGS = frozenset({"v0.2.0-estimate-predict"})


@pytest.fixture
def fixture_dir() -> Callable[[str], Path]:
    def get(name: str) -> Path:
        path = FIXTURES / name
        assert path.is_dir(), f"no fixture {name}"
        return path

    return get


@pytest.fixture
def fake_runtime(tmp_path: Path) -> Callable[..., Path]:
    """Make a fake `praenora` binary that replays a fixture; returns the binary's path."""

    def make(
        fixture: str = "v0.2.0-estimate-predict",
        delay: float = 0.0,
        exit_code: int = 0,
        reads: str = "",
    ):
        root = tmp_path / f"rt-{fixture}"
        return make_fake_runtime(root, FIXTURES / fixture, delay, exit_code, reads)

    return make

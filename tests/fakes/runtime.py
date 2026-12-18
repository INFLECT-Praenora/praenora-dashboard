"""A fake `praenora` binary for tests: a shim that runs fake_praenora.py with a fixture."""

from __future__ import annotations

import shlex
import sys
from pathlib import Path

SCRIPT = Path(__file__).with_name("fake_praenora.py")


def make_fake_runtime(
    root: Path, fixture: Path, delay: float = 0.0, exit_code: int = 0, reads: str = ""
) -> Path:
    """Create `<root>/bin/praenora` replaying `fixture`; return its path. With `reads`, its runs
    fail unless that path, relative to their working directory, exists."""
    binary = root / "bin" / "praenora"
    binary.parent.mkdir(parents=True, exist_ok=True)
    env = {
        "FAKE_PRAENORA_FIXTURE": str(fixture),
        "FAKE_PRAENORA_DELAY": str(delay),
        "FAKE_PRAENORA_EXIT": str(exit_code),
        "FAKE_PRAENORA_READS": reads,
    }
    exports = " ".join(f"{k}={shlex.quote(v)}" for k, v in env.items())
    binary.write_text(
        f'#!/bin/sh\n{exports} exec {shlex.quote(sys.executable)} {shlex.quote(str(SCRIPT))} "$@"\n'
    )
    binary.chmod(0o755)
    return binary

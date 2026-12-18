"""Find out what a `praenora` binary is and what it can do, by asking it."""

from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path

from praenora_dashboard.runtimes.models import Capabilities, RuntimeInfo

TIMEOUT_S = 20.0


class ProbeError(RuntimeError):
    pass


async def run_text(binary: Path, *args: str, timeout: float = TIMEOUT_S) -> tuple[int, str, str]:
    try:
        proc = await asyncio.create_subprocess_exec(
            str(binary),
            *args,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            stdin=asyncio.subprocess.DEVNULL,
        )
    except OSError as exc:
        raise ProbeError(f"{binary} could not be started: {exc.strerror or exc}") from exc
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout)
    except TimeoutError as exc:
        proc.kill()
        await proc.wait()
        raise ProbeError(f"{binary} {' '.join(args)} did not answer in {timeout} s") from exc
    return proc.returncode or 0, out.decode(errors="replace"), err.decode(errors="replace")


def capabilities_from_help(root_help: str, run_help: str) -> Capabilities:
    return Capabilities(
        trace_messages="--trace " in run_help or "--trace]" in run_help,
        status_file="--status-file" in run_help,
        json_logs="--log-format" in run_help,
        trace_timings="--trace-timings" in run_help,
        control_api="--listen" in run_help,
        serve=re.search(r"^\s+serve\b", root_help, re.MULTILINE) is not None,
    )


async def probe_runtime(binary: Path) -> RuntimeInfo:
    if not binary.is_file():
        raise ProbeError(f"{binary} does not exist")
    code, out, err = await run_text(binary, "version", "--json")
    try:
        doc = json.loads(out)
        result = doc["result"]
    except (json.JSONDecodeError, KeyError, TypeError) as exc:
        raise ProbeError(f"{binary} version --json failed ({code}): {err.strip()[:300]}") from exc
    _, root_help, _ = await run_text(binary, "--help")
    _, run_help, _ = await run_text(binary, "run", "--help")
    return RuntimeInfo(
        version=str(result.get("runtime", "?")),
        sdk=result.get("sdk"),
        pmp=result.get("pmp"),
        platform=result.get("platform"),
        compiler=result.get("compiler"),
        build_type=result.get("build_type"),
        formats=dict(result.get("formats") or {}),
        capabilities=capabilities_from_help(root_help, run_help),
    )

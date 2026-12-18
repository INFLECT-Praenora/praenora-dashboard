"""Fake Praenora CLI that replays a captured fixture run (see tests/fakes/runtime.py).

Answers `version`, `--help`, `run --help`, `graph`, `catalog show`, `validate` from the fixture,
and `run` by writing the fixture's log, message trace, outputs and status into the requested
paths tick by tick, sleeping FAKE_PRAENORA_DELAY seconds per tick. SIGINT stops at the next tick
boundary with exit 130. FAKE_PRAENORA_EXIT=3 makes `validate` and `run` fail validation.
`run` writes its working directory into `<output-dir>/cwd.txt`; with FAKE_PRAENORA_READS, it fails
at tick 0, as a module would, unless that path (relative to the working directory) exists.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import sys
import time
from pathlib import Path

FIXTURE = Path(os.environ["FAKE_PRAENORA_FIXTURE"])
DELAY = float(os.environ.get("FAKE_PRAENORA_DELAY", "0"))
FORCED_EXIT = int(os.environ.get("FAKE_PRAENORA_EXIT", "0"))
READS = os.environ.get("FAKE_PRAENORA_READS", "")
STOP = False

CONFIG_ERROR = {
    "ok": False,
    "error": {"code": 300, "name": "CONFIG_INVALID", "message": "the configuration is invalid"},
    "diagnostics": [{"severity": "error", "code": "CONFIG_INVALID", "message": "bad step"}],
}


def emit(doc: object) -> None:
    sys.stdout.write(json.dumps(doc) + "\n")
    sys.stdout.flush()


def option(args: list[str], name: str) -> str | None:
    return args[args.index(name) + 1] if name in args else None


def attr(record: dict, key: str) -> object:
    attributes = record.get("attributes", {})
    return attributes.get(key, attributes.get(f"praenora.{key}"))


def write_status(path: str | None, final: dict, state: str, ticks: int) -> None:
    if not path:
        return
    doc = json.loads(json.dumps(final))
    doc["workflow"]["state"] = state
    doc["workflow"]["ticks_completed"] = ticks
    doc["workflow"]["current_tick"] = ticks - 1 if ticks else None
    tmp = Path(f"{path}.tmp-{os.getpid()}")
    tmp.write_text(json.dumps(doc))
    tmp.replace(path)


def append(path: Path, lines: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        fh.writelines(lines)


def run(args: list[str]) -> int:
    if FORCED_EXIT:
        emit(CONFIG_ERROR)
        return FORCED_EXIT
    out = Path(option(args, "--output-dir") or "")
    status_file, log_file = option(args, "--status-file"), option(args, "--log-file")
    final_status = json.loads((FIXTURE / "status.json").read_text())
    log_lines = (FIXTURE / "run.log").read_text().splitlines(keepends=True)
    trace_src = FIXTURE / "out" / "trace" / "messages.jsonl"
    trace_lines = trace_src.read_text().splitlines(keepends=True) if "--trace" in args else []
    outputs = {
        p.name: p.read_text().splitlines(keepends=True)
        for p in sorted((FIXTURE / "out" / "outputs").glob("*.jsonl"))
    }
    trace_pos = 0
    ticks = 0
    (out / "outputs").mkdir(parents=True, exist_ok=True)
    (out / "cwd.txt").write_text(os.getcwd())
    if READS and not Path(READS).exists():
        message = f"step 'estimate': invoke failed at tick 0 with status 4 (NOT_FOUND): no {READS}"
        emit({"ok": False, "error": {"code": 400, "name": "STEP_FAILED", "message": message}})
        return 4
    shutil.copy(FIXTURE / "out" / "run-record.json", out / "run-record.json")
    write_status(status_file, final_status, "running", 0)

    for line in log_lines:
        if log_file:
            append(Path(log_file), [line])
        record = json.loads(line)
        if attr(record, "event") != "tick.completed":
            continue
        tick = int(attr(record, "tick"))  # type: ignore[arg-type]
        while trace_pos < len(trace_lines):
            rec_tick = json.loads(trace_lines[trace_pos]).get("tick")
            if rec_tick is not None and rec_tick > tick:
                break
            append(out / "trace" / "messages.jsonl", [trace_lines[trace_pos]])
            trace_pos += 1
        for name, lines in outputs.items():
            append(out / "outputs" / name, [ln for ln in lines if json.loads(ln)["tick"] == tick])
        ticks = tick + 1
        write_status(status_file, final_status, "running", ticks)
        time.sleep(DELAY)
        if STOP:
            stopped = {**record, "body": "run stopped", "attributes": {"event": "run.stopped"}}
            if log_file:
                append(Path(log_file), [json.dumps(stopped) + "\n"])
            write_status(status_file, final_status, "stopped", ticks)
            emit({"ok": False, "error": {"code": 130, "name": "RUN_STOPPED", "message": "stopped"}})
            return 130

    append(out / "trace" / "messages.jsonl", trace_lines[trace_pos:]) if trace_lines else None
    timings = FIXTURE / "out" / "trace" / "timings.json"
    if "--trace-timings" in args and timings.is_file():
        shutil.copy(timings, out / "trace" / "timings.json")
    write_status(status_file, final_status, "completed", ticks)
    sys.stdout.write((FIXTURE / "stdout.json").read_text())
    return int((FIXTURE / "exit_code").read_text())


def main(args: list[str]) -> int:
    def on_sigint(_signum: int, _frame: object) -> None:
        global STOP
        STOP = True

    signal.signal(signal.SIGINT, on_sigint)
    signal.signal(signal.SIGTERM, on_sigint)
    if args[:1] == ["--help"]:
        sys.stdout.write((FIXTURE / "help" / "root.txt").read_text())
        return 0
    if args[:2] == ["run", "--help"]:
        sys.stdout.write((FIXTURE / "help" / "run.txt").read_text())
        return 0
    if args[:1] == ["version"]:
        sys.stdout.write((FIXTURE / "version.json").read_text())
        return 0
    if args[:1] == ["graph"]:
        emit({"ok": True, "result": json.loads((FIXTURE / "graph.json").read_text())})
        return 0
    if args[:2] == ["catalog", "show"]:
        entry = FIXTURE / "catalog" / f"{args[2]}.json"
        if not entry.is_file():
            emit({"ok": False, "error": {"code": 404, "name": "NOT_FOUND", "message": args[2]}})
            return 3
        emit({"ok": True, "result": json.loads(entry.read_text())})
        return 0
    if args[:1] == ["validate"]:
        if FORCED_EXIT:
            emit(CONFIG_ERROR)
            return FORCED_EXIT
        emit({"ok": True, "result": {"ok": True, "diagnostics": []}})
        return 0
    if args[:1] == ["run"]:
        return run(args[1:])
    sys.stderr.write(f"fake praenora: unsupported command {args}\n")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

"""Capture a sanitized fixture run from a real Praenora runtime.

Runs a workflow configuration with every telemetry source the runtime offers, records the CLI
documents the dashboard reads (version, help, graph, catalog entries), and replaces absolute
paths with `/fixture/...` placeholders so the result can be committed.

    uv run python scripts/capture_fixture.py --runtime <bin/praenora> --config <workflow.yaml> \
        --module-path <dir> --name <fixture-name>
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

FORBIDDEN = ("/Users/", "/home/", "/private/", "/var/folders/")
DEST = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "runs"


def cli(runtime: Path, *args: str) -> str:
    done = subprocess.run([str(runtime), *args], capture_output=True, text=True, check=False)
    return done.stdout


def cli_json(runtime: Path, *args: str) -> dict:
    doc = json.loads(cli(runtime, *args, "--json"))
    if not doc.get("ok"):
        raise SystemExit(f"{' '.join(args)} failed: {doc.get('error')}")
    return doc["result"]


def search_args(module_paths: list[Path], catalog_paths: list[Path]) -> list[str]:
    args: list[str] = []
    for p in module_paths:
        args += ["--module-path", str(p)]
    for p in catalog_paths:
        args += ["--catalog-path", str(p)]
    return args


def replacements(
    run_dir: Path, config: Path, runtime_root: Path, modules: list[Path], catalogs: list[Path]
) -> list[tuple[str, str]]:
    pairs: list[tuple[str, str]] = [
        (str(run_dir), "/fixture/run"),
        (str(config.parent), "/fixture/workspace"),
        (str(runtime_root), "/fixture/runtime"),
        (str(Path.home()), "/fixture/home"),
    ]
    pairs += [(str(p), f"/fixture/modules/{i}") for i, p in enumerate(modules)]
    pairs += [(str(p), f"/fixture/catalog/{i}") for i, p in enumerate(catalogs)]
    expanded: list[tuple[str, str]] = []
    for src, dst in pairs:
        expanded.append((src, dst))
        resolved = str(Path(src).resolve())
        if resolved != src:
            expanded.append((resolved, dst))
        if src.startswith("/var/") or src.startswith("/tmp/"):
            expanded.append(("/private" + src, dst))
    return sorted(set(expanded), key=lambda pair: len(pair[0]), reverse=True)


def sanitize_tree(root: Path, pairs: list[tuple[str, str]]) -> None:
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8")
        for src, dst in pairs:
            text = text.replace(src, dst)
        path.write_text(text, encoding="utf-8")
        for marker in FORBIDDEN:
            if marker in text:
                raise SystemExit(f"{path}: still holds a path under {marker}")


def capture(args: argparse.Namespace) -> Path:
    runtime: Path = args.runtime.resolve()
    config: Path = args.config.resolve()
    modules = [p.resolve() for p in args.module_path]
    catalogs = [p.resolve() for p in args.catalog_path]
    search = search_args(modules, catalogs)
    run_help = cli(runtime, "run", "--help")

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp) / "capture"
        (work / "help").mkdir(parents=True)
        (work / "catalog").mkdir()
        (work / "version.json").write_text(cli(runtime, "version", "--json"))
        (work / "help" / "root.txt").write_text(cli(runtime, "--help"))
        (work / "help" / "run.txt").write_text(run_help)

        graph = cli_json(runtime, "graph", str(config), "--format", "json", *search)
        (work / "graph.json").write_text(json.dumps(graph, indent=2) + "\n")
        wf = graph["workflow"]
        ids = [f"{wf['name']}@{wf['version']}"]
        definition = cli_json(runtime, "catalog", "show", ids[0], *search)
        ids += [
            f"{s['capability']}@{s['capability_version']}" for s in definition["steps"].values()
        ]
        for entry in dict.fromkeys(ids):
            doc = cli_json(runtime, "catalog", "show", entry, *search)
            (work / "catalog" / f"{entry}.json").write_text(json.dumps(doc, indent=2) + "\n")

        argv = [
            str(runtime), "run", str(config), *search,
            "--output-dir", str(work / "out"),
            "--status-file", str(work / "status.json"),
            "--log-level", "debug", "--log-format", "json",
            "--log-file", str(work / "run.log"),
            "--trace", "--json",
        ]  # fmt: skip
        if "--trace-timings" in run_help:
            argv.append("--trace-timings")
        if args.ticks is not None:
            argv += ["--ticks", str(args.ticks)]
        done = subprocess.run(argv, capture_output=True, text=True, check=False)
        (work / "stdout.json").write_text(done.stdout)
        (work / "exit_code").write_text(f"{done.returncode}\n")

        runtime_root = runtime.parent.parent
        sanitize_tree(work, replacements(work, config, runtime_root, modules, catalogs))
        dest = args.dest / args.name
        if dest.exists():
            shutil.rmtree(dest)
        shutil.copytree(work, dest)
    return dest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--runtime", type=Path, required=True, help="the praenora binary")
    parser.add_argument("--config", type=Path, required=True, help="workflow configuration")
    parser.add_argument("--module-path", type=Path, action="append", default=[])
    parser.add_argument("--catalog-path", type=Path, action="append", default=[])
    parser.add_argument("--name", required=True, help="fixture directory name")
    parser.add_argument("--ticks", type=int)
    parser.add_argument("--dest", type=Path, default=DEST)
    args = parser.parse_args(argv)
    os.environ.pop("PRAENORA_LOG_LEVEL", None)
    print(capture(args))
    return 0


if __name__ == "__main__":
    sys.exit(main())

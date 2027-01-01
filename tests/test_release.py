"""Release consistency: one version everywhere, and a release workflow with pinned actions."""

from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

import yaml

from praenora_dashboard import __version__
from praenora_dashboard.runtimes import compat

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"
DOCKERFILE = ROOT / "Dockerfile"
SEMVER = re.compile(r"\d+\.\d+\.\d+")


def project_version() -> str:
    return tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]["version"]


def test_project_version_is_plain_semver() -> None:
    assert SEMVER.fullmatch(project_version())


def test_every_file_names_the_project_version() -> None:
    version = project_version()
    package = json.loads((ROOT / "frontend" / "package.json").read_text())
    lock = json.loads((ROOT / "frontend" / "package-lock.json").read_text())
    uv_lock = tomllib.loads((ROOT / "uv.lock").read_text())
    (locked,) = [p for p in uv_lock["package"] if p["name"] == "praenora-dashboard"]
    assert {
        "src/praenora_dashboard/__init__.py": __version__,
        "frontend/package.json": package["version"],
        "frontend/package-lock.json": lock["version"],
        "frontend/package-lock.json packages['']": lock["packages"][""]["version"],
        "uv.lock": locked["version"],
    } == dict.fromkeys(
        [
            "src/praenora_dashboard/__init__.py",
            "frontend/package.json",
            "frontend/package-lock.json",
            "frontend/package-lock.json packages['']",
            "uv.lock",
        ],
        version,
    )


def test_packages_carry_the_built_client() -> None:
    # The client is git-ignored, so hatch takes it only as an artifact; `uv build` builds the
    # wheel from the sdist, so both targets need it.
    hatch = tomllib.loads((ROOT / "pyproject.toml").read_text())["tool"]["hatch"]["build"]
    assert "src/praenora_dashboard/static/**" in hatch.get("artifacts", [])


def test_the_wheel_carries_the_compat_table() -> None:
    # Installed, the package has no repository around it: the wheel puts compat/runtimes.toml
    # where the server looks first.
    wheel = tomllib.loads((ROOT / "pyproject.toml").read_text())["tool"]["hatch"]["build"]
    wheel = wheel["targets"]["wheel"]
    packaged = compat.PACKAGED_FILE.relative_to(ROOT / "src").as_posix()
    assert wheel.get("force-include", {}).get("compat/runtimes.toml") == packaged


def test_the_client_is_built_with_the_notices_of_what_it_bundles() -> None:
    # Their licenses ask for it. The Build workflow checks that the wheel holds the file.
    name = "third-party-licenses.txt"
    config = (ROOT / "frontend" / "vite.config.ts").read_text()
    assert f'const LICENSES = "{name}"' in config and "license: { fileName: LICENSES }" in config
    workflow = yaml.safe_load((WORKFLOWS / "build.yml").read_text())
    steps = {step.get("name"): step for step in workflow["jobs"]["package"]["steps"]}
    assert name in steps["Check the packages"]["run"]


def test_compat_notes_show_whole_in_the_release_notes() -> None:
    # The Build workflow copies them into Markdown, where GitHub drops <placeholders> as unknown
    # HTML tags unless they are in a code span.
    table = tomllib.loads((ROOT / "compat" / "runtimes.toml").read_text())
    notes = {r["version"]: re.sub(r"`[^`]*`", "", r.get("notes", "")) for r in table["runtime"]}
    assert [version for version, text in notes.items() if "<" in text] == []


def test_build_workflow_exists() -> None:
    assert (WORKFLOWS / "build.yml").is_file()


def test_actions_are_pinned_to_commits() -> None:
    pinned = re.compile(r"uses: [\w.-]+/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$")
    lines = [
        (path.name, n, line.strip())
        for path in sorted(WORKFLOWS.glob("*.yml"))
        for n, line in enumerate(path.read_text().splitlines(), 1)
        if re.match(r"\s*(- )?uses:", line)
    ]
    assert lines
    assert [entry for entry in lines if not pinned.fullmatch(entry[2].removeprefix("- "))] == []


def test_runners_are_fixed_images() -> None:
    fixed = re.compile(r"ubuntu-\d+\.\d+|macos-\d+|windows-\d+")
    labels: list[str] = []
    for path in WORKFLOWS.glob("*.yml"):
        for job in yaml.safe_load(path.read_text())["jobs"].values():
            runs_on = job["runs-on"]
            if runs_on == "${{ matrix.runner }}":
                labels += job["strategy"]["matrix"]["runner"]
            else:
                labels.append(runs_on)
    assert labels
    assert [label for label in labels if not fixed.fullmatch(label)] == []


def test_container_images_are_pinned_to_digests() -> None:
    pinned = re.compile(r"FROM [\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}( AS [\w-]+)?")
    lines = [line for line in DOCKERFILE.read_text().splitlines() if line.startswith("FROM ")]
    assert lines
    assert [line for line in lines if not pinned.fullmatch(line)] == []


def test_container_runs_the_pinned_python() -> None:
    python = (ROOT / ".python-version").read_text().strip()
    lines = [line for line in DOCKERFILE.read_text().splitlines() if line.startswith("FROM ")]
    assert lines[-1].startswith(f"FROM python:{python}-slim-")
